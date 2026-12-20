#!/usr/bin/env python3
"""Local, JSON-only storage adapter for PersonaDelta. No model calls."""

import argparse
import datetime
import json
import pathlib
import sqlite3
import urllib.error
import urllib.parse
import urllib.request


HERE = pathlib.Path(__file__).resolve()
DEFAULT_DB = HERE.parent.parent.parent.parent / "apps/server/data/personadelta.db"
SCHEMA = json.loads((HERE.parents[1] / "schemas/profile.schema.json").read_text(encoding="utf-8"))
DEFS = SCHEMA["definitions"]
AXES = tuple(SCHEMA["properties"]["derived_axes"]["properties"])
CONTEXTS = DEFS["Context"]["enum"]
CAUSES = DEFS["CalibratedAnchor"]["properties"]["root_cause"]["enum"]
WEIGHTS = {rule["properties"]["source"]["const"]: rule["properties"]["weight"]["const"]
           for rule in DEFS["Evidence"]["oneOf"]}
LANGUAGE = "真实文字语言指纹"
CONFLICT = "深度亲密冲突处理"
METRICS = """
count(*) AS total, avg(score) AS hit_rate,
count(*) FILTER (WHERE json_extract(details,'$.confidence')='high') AS high_confidence_total,
avg(score) FILTER (WHERE json_extract(details,'$.confidence')='high') AS high_confidence_hit_rate
"""


def dump(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def timestamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def union(old, new):
    return list(dict.fromkeys(old + new))


def string(value, limit=160):
    require(isinstance(value, str) and 0 < len(value.strip()) <= limit, "Invalid text field")
    value = value.strip()
    require(len(value.encode("utf-16-le")) <= 2 * limit and
            not any(marker in value.lower() for marker in ("\n", "\r", "data:image", "http:", "https:", "@")),
            "Use de-identified features, not raw material")
    digits = token = 0
    for char in value:
        digits = digits + 1 if char.isascii() and char.isdigit() else 0
        token = token + 1 if char.isascii() and (char.isalnum() or char in "+/") else 0
        require(digits < 7 and token < 48, "Remove long identifiers or encoded data")
    return value


def items(value, limit=8, choices=None):
    require(isinstance(value, list) and len(value) <= limit, "Invalid list")
    result = [string(v) for v in value]
    require(choices is None or all(v in choices for v in result), "Unknown category")
    return union([], result)


def patch_from(path):
    """Normalize only whitelisted features. Never import identifiers, evidence or anchors."""
    require(path.stat().st_size <= 512_000, "Input too large")
    data = json.loads(path.read_text(encoding="utf-8"))
    require(isinstance(data, dict), "Expected a JSON object")
    source = data.get("source_type")
    require(source in WEIGHTS and source != "calibrated_truth", "Invalid source_type")
    context = data.get("context_tag", "quiz" if source == "self_quiz" else None)
    require(context is None or context in CONTEXTS, "Invalid context_tag")
    if source == "chat_log":
        require(context and context != "quiz", "chat_log requires a relationship context_tag")

    patch = {"source_type": source, "axes": [], "context_deltas": []}
    if context:
        patch["context_tag"] = context
    for section in ("language_fingerprint", "defense_and_triggers"):
        supplied = data.get(section, {})
        require(isinstance(supplied, dict), "Invalid feature section")
        patch[section] = {}
        for key in SCHEMA["properties"][section]["properties"]:
            value = supplied.get(key)
            if key == "average_sentence_length_chars":
                require(value is None or (type(value) in (int, float) and 0 <= value <= 10000),
                        "Invalid sentence length")
            elif key == "reply_rhythm":
                value = None if value is None else string(value)
            else:
                value = items(supplied.get(key, []))
            patch[section][key] = value

    changes = data.get("derived_axes", {})
    require(isinstance(changes, dict), "Invalid derived_axes")
    for name, axis in changes.items():
        require(name in AXES, "Unknown axis")
        if axis is None:
            continue
        require(isinstance(axis, dict), "Invalid axis")
        confidence = axis.get("confidence")
        require(type(confidence) in (int, float) and 0 <= confidence <= 100, "Invalid confidence")
        patch["axes"].append({"axis": name, "value": string(axis.get("value")), "confidence": confidence})

    deltas = data.get("context_deltas", [])
    require(isinstance(deltas, list) and len(deltas) <= 32, "Invalid context_deltas")
    for delta in deltas:
        require(isinstance(delta, dict) and delta.get("context") in CONTEXTS, "Invalid context")
        patch["context_deltas"].append({key: string(delta.get(key))
                                        for key in ("context", "baseline", "observed_difference")})

    gaps = data.get("blind_spots", {})
    require(isinstance(gaps, dict), "Invalid blind_spots")
    patch["blind_spots"] = {
        "missing_contexts": items(gaps.get("missing_contexts", []), choices=CONTEXTS),
        "low_confidence_axes": items(gaps.get("low_confidence_axes", []), choices=AXES),
        "uncovered": items(gaps.get("uncovered", []), choices=(LANGUAGE, CONFLICT)),
    }
    require(patch["axes"] or deltas or any(patch["blind_spots"].values()) or
            any(patch["defense_and_triggers"].values()) or any(patch["language_fingerprint"].values())
            or patch["language_fingerprint"]["average_sentence_length_chars"] is not None,
            "No mergeable features")
    return patch


def update_gap(profile, name, force=False):
    low = profile["blind_spots"]["low_confidence_axes"]
    if force or profile["derived_axes"][name]["confidence"] < 50:
        if name not in low:
            low.append(name)
    elif name in low:
        low.remove(name)


def merge(profile, patch, event):
    source = patch["source_type"]
    weight = WEIGHTS[source]
    for section in ("language_fingerprint", "defense_and_triggers"):
        old = profile[section]
        for key, value in patch[section].items():
            if isinstance(value, list):
                old[key] = union(old[key], value)
            elif value is not None:
                if key == "average_sentence_length_chars" and old[key] is not None:
                    value = (value + old[key]) / 2
                old[key] = value

    # Match mergeAxes in the Web service, including JS rounding for nonnegative values.
    for change in patch["axes"]:
        name, value = change["axis"], change["value"]
        strength = int(weight * change["confidence"] + 0.5)
        axis = profile["derived_axes"][name]
        evidence = {"source": source, "weight": weight, "reference": event}
        if not axis:
            profile["derived_axes"][name] = {"value": value, "confidence": strength, "evidence": [evidence]}
        else:
            best = max(e["weight"] for e in axis["evidence"])
            current = axis["confidence"]
            if weight > best or (weight == best and value != axis["value"] and strength > current):
                axis.update(value=value, confidence=strength)
            elif weight == best and value == axis["value"]:
                axis["confidence"] = min(int(best * 100), int(current + (100-current)*strength/100 + 0.5))
            axis["evidence"].append(evidence)
            if weight < best:
                continue  # Weaker evidence must not clear a previously flagged blind spot.
        update_gap(profile, name)

    seen = {patch.get("context_tag")}
    for delta in patch["context_deltas"]:
        seen.add(delta["context"])
        if delta not in profile["context_deltas"]:
            profile["context_deltas"].append(delta)
    gaps = profile["blind_spots"]
    for key in ("missing_contexts", "low_confidence_axes"):
        gaps[key] = union(gaps[key], patch["blind_spots"][key])
    gaps["missing_contexts"] = [c for c in gaps["missing_contexts"] if c not in seen]

    def conflict(deltas):
        return any(d["context"] == "partner" and any(word in d["observed_difference"]
                   for word in ("争执", "争吵", "冲突", "吵架", "冷战")) for d in deltas)

    pending = gaps.get("uncovered", [])
    lang = profile["language_fingerprint"]
    if source != "chat_log":
        if lang["average_sentence_length_chars"] is None and not lang["frequent_expressions"]:
            pending = union(pending, [LANGUAGE])
        if not conflict(profile["context_deltas"]):
            pending = union(pending, [CONFLICT])
    pending = union(pending, patch["blind_spots"]["uncovered"])
    if pending or "uncovered" in gaps or source != "chat_log":
        if source == "chat_log":
            lang = patch["language_fingerprint"]
            if lang["average_sentence_length_chars"] is not None or lang["frequent_expressions"]:
                pending = [g for g in pending if g != LANGUAGE]
            if conflict(patch["context_deltas"]):
                pending = [g for g in pending if g != CONFLICT]
        gaps["uncovered"] = pending


def compact(profile):
    """Return a bounded prediction view, never a replacement document."""
    profile.pop("stats", None)
    for key in ("language_fingerprint", "defense_and_triggers"):
        for name, value in profile[key].items():
            if isinstance(value, list):
                profile[key][name] = value[-8:]
    profile["context_deltas"] = [d for c in CONTEXTS for d in
                                 [item for item in profile["context_deltas"] if item["context"] == c][-6:]]
    anchors = profile["calibrated_anchors"]
    warnings = []
    for name, axis in profile["derived_axes"].items():
        if axis:
            evidence = axis.pop("evidence")
            axis["sources"] = list(dict.fromkeys(e["source"] for e in evidence))
            refs = [e["reference"].split("/")[-1] for e in evidence if e["source"] == "calibrated_truth"]
            if len(refs) >= 2 and all(i.isdecimal() and int(i) < len(anchors) and
                                      anchors[int(i)]["score"] == 0 for i in refs[-2:]):
                warnings.append(name)
    if warnings:
        profile["needs_chat_log_or_probe"] = warnings
    profile["calibrated_anchors"] = [
        {k: (v[:160] if isinstance(v, str) else v) for k, v in anchor.items()}
        for anchor in anchors[-12:]
    ]
    return profile


def calibrate(profile, details, args):
    score = args.score
    if score == 0 or (score == 0.5 and details["confidence"] == "high"):
        require(args.root_cause, "This calibration requires --root-cause")
    anchors = profile["calibrated_anchors"]
    anchor = {"question": details["natural_question"], "prediction": details["prediction"],
              "actual_answer": args.actual, "score": score, "weight": 1.0, "verified_at": timestamp()}
    if args.root_cause:
        anchor["root_cause"] = args.root_cause
    anchors.append(anchor)
    for name in dict.fromkeys(details["affected_axes"]):
        axis = profile["derived_axes"][name]
        ref = {"source": "calibrated_truth", "weight": 1.0,
               "reference": "#/calibrated_anchors/" + str(len(anchors)-1)}
        if axis:
            adjustment = {1: 10, 0.5: -3, 0: -20}[score]
            axis["confidence"] = min(100, max(0, axis["confidence"] + adjustment))
            if score != 1 and all(e["weight"] <= 0.6 for e in axis["evidence"]):
                axis["value"] = "早期推断待修正，以实测锚点 #" + str(len(anchors)) + " 为准"
            axis["evidence"].append(ref)
        else:
            profile["derived_axes"][name] = {"value": "仅有单次实测，尚待归纳", "confidence": 20, "evidence": [ref]}
        update_gap(profile, name, args.root_cause == "blind_spot_violation")
    return anchor


def report(profile, stats):
    return {"id": profile["id"], **stats, "anchor_count": len(profile["calibrated_anchors"]),
            "blind_spots": profile["blind_spots"]}


def direct(db, args, patch):
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("BEGIN IMMEDIATE" if args.command in ("merge", "calibrate") else "BEGIN")
    if args.command == "list":
        rows = db.execute(f"""
            SELECT p.id,p.alias,p.updated_at,p.version,
              json_array_length(p.document,'$.blind_spots.missing_contexts') +
              json_array_length(p.document,'$.blind_spots.low_confidence_axes') +
              coalesce(json_array_length(p.document,'$.blind_spots.uncovered'),0) AS blind_count,
              coalesce(s.total,0) AS total, s.hit_rate,
              coalesce(s.high_confidence_total,0) AS high_confidence_total,s.high_confidence_hit_rate
            FROM profiles p LEFT JOIN (
              SELECT profile_id,{METRICS} FROM predictions WHERE score IS NOT NULL GROUP BY profile_id
            ) s ON p.id=s.profile_id ORDER BY p.updated_at DESC
        """)
        return [dict(row) for row in rows]

    row = db.execute("SELECT document FROM profiles WHERE id=?", (args.id,)).fetchone()
    require(row, "Profile not found")
    profile = json.loads(row["document"])
    if args.command == "get":
        return compact(profile)

    def stats():
        return dict(db.execute(f"SELECT {METRICS} FROM predictions WHERE profile_id=? AND score IS NOT NULL",
                               (args.id,)).fetchone())

    if args.command == "stats":
        return report(profile, stats())
    if args.command == "merge":
        event = db.execute("SELECT lower(hex(randomblob(16)))").fetchone()[0]
        merge(profile, patch, event)
        db.execute("INSERT INTO ingest_events(id,profile_id,source,payload) VALUES (?,?,?,?)",
                   (event, args.id, patch["source_type"], dump(patch)))
    else:
        row = db.execute("SELECT details,score FROM predictions WHERE id=? AND profile_id=?",
                         (args.prediction_id, args.id)).fetchone()
        require(row, "Prediction not found for this profile")
        require(row["score"] is None, "Prediction already calibrated")
        require(row["details"], "Legacy prediction has no forecast metadata")
        anchor = calibrate(profile, json.loads(row["details"]), args)
        db.execute("""UPDATE predictions SET score=?, actual_answer=?, weight=1, calibrated_at=CURRENT_TIMESTAMP
                      WHERE id=? AND profile_id=? AND score IS NULL""",
                   (args.score, args.actual, args.prediction_id, args.id))
    profile["version"] += 1
    profile["updated_at"] = timestamp()
    db.execute("UPDATE profiles SET document=? WHERE id=?", (dump(profile), args.id))
    if args.command == "merge":
        return compact(profile)
    return {"anchor": anchor, "stats": stats()}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def via_api(args, patch):
    parsed = urllib.parse.urlsplit(args.api_url.rstrip("/"))
    require(parsed.scheme in ("http", "https") and parsed.hostname in ("127.0.0.1", "::1", "localhost")
            and parsed.username is None and not parsed.query and not parsed.fragment
            and parsed.path in ("", "/api"), "Use a local Express URL")
    base = parsed.scheme + "://" + parsed.netloc + "/api"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    headers = {"Content-Type": "application/json"}
    if args.admin_token_file:
        token = args.admin_token_file.read_text(encoding="utf-8").strip()
        require(token and token.isascii() and token.isprintable(), "Invalid admin token file")
        headers["X-Admin-Token"] = token

    def request(path, body=None):
        req = urllib.request.Request(base + path, data=None if body is None else dump(body).encode("utf-8"),
                                     headers=headers)
        try:
            with opener.open(req, timeout=15) as response:
                return json.load(response)
        except urllib.error.HTTPError as exc:
            raise ValueError("Express HTTP " + str(exc.code) + ": " +
                             str(json.load(exc).get("error", "request failed"))) from None

    if args.command == "list":
        return request("/profiles")
    path = "/profiles/" + urllib.parse.quote(args.id, safe="")
    if args.command == "calibrate":
        body = {"profile_id": args.id, "actual_answer": args.actual, "score": args.score}
        if args.root_cause:
            body["root_cause"] = args.root_cause
        result = request("/predictions/" + urllib.parse.quote(args.prediction_id, safe="") + "/calibrate", body)
        return {"anchor": result["anchor"], "stats": result["stats"]}
    if args.command == "merge":
        return compact(request(path + "/merge", patch))
    profile = request(path)
    return report(profile, profile["stats"]) if args.command == "stats" else compact(profile)


class Parser(argparse.ArgumentParser):
    def error(self, message):
        print(dump({"error": "Invalid arguments. See --help."}))
        self.exit(2)


def main():
    parser = Parser(description=__doc__)
    connection = parser.add_mutually_exclusive_group()
    connection.add_argument("--db", type=pathlib.Path, default=DEFAULT_DB,
                            help="Existing PersonaDelta SQLite file (default: apps/server/data/personadelta.db)")
    connection.add_argument("--api-url", help="Local Express origin, e.g. http://127.0.0.1:3001")
    parser.add_argument("--admin-token-file", type=pathlib.Path, help="File containing only the local API admin token")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("list", help="Profile summaries and hit rates")
    for name, help_text in (("get", "Compact prediction input"), ("stats", "Rates, anchor count and gaps"),
                            ("merge", "Apply a de-identified feature patch"), ("calibrate", "Grade a stored prediction")):
        command = commands.add_parser(name, help=help_text)
        command.add_argument("--id", required=True)
        if name == "merge":
            command.add_argument("--input", type=pathlib.Path, required=True)
        elif name == "calibrate":
            command.add_argument("--prediction-id", required=True)
            command.add_argument("--score", type=float, choices=(1, 0.5, 0), required=True)
            command.add_argument("--actual", required=True)
            command.add_argument("--root-cause", choices=CAUSES, help="Required for misses and high-confidence partial hits")
    args = parser.parse_args()
    require(not args.admin_token_file or args.api_url, "--admin-token-file requires --api-url")
    if args.command == "calibrate":
        args.actual = args.actual.strip()
        require(0 < len(args.actual.encode("utf-16-le")) <= 4000, "Expected a nonempty answer up to 2000 characters")
        if args.score == 0:
            require(args.root_cause, "This calibration requires --root-cause")
    patch = patch_from(args.input) if args.command == "merge" else None
    if args.api_url:
        return via_api(args, patch)
    # Never silently create a different database when the supplied path is wrong.
    mode = "rw" if args.command in ("merge", "calibrate") else "ro"
    uri = args.db.expanduser().resolve().as_uri() + "?mode=" + mode
    db = sqlite3.connect(uri, uri=True, timeout=5)
    try:
        with db:
            return direct(db, args, patch)
    finally:
        db.close()


if __name__ == "__main__":
    try:
        print(dump(main()))
    except (json.JSONDecodeError, UnicodeError, RecursionError):
        print(dump({"error": "Invalid JSON or encoding"}))
        raise SystemExit(1)
    except (sqlite3.Error, OSError):
        print(dump({"error": "Check file access, Web database initialization and local service availability"}))
        raise SystemExit(1)
    except ValueError as exc:
        print(dump({"error": str(exc)}))
        raise SystemExit(1)
    except (KeyError, TypeError, AttributeError, IndexError):
        print(dump({"error": "Unexpected input or database structure"}))
        raise SystemExit(1)
