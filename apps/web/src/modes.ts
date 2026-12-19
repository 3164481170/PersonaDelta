import {
  MessageSquareText,
  ClipboardList,
  MessagesSquare,
  ScanEye,
} from "lucide-react";
export const modes = [
  {
    key: "chat",
    name: "聊天记录",
    icon: MessageSquareText,
    desc: "粘贴对话或上传截图，提取语言与行为特征。",
  },
  {
    key: "quiz",
    name: "分享问卷",
    icon: ClipboardList,
    desc: "分享日常小测，了解对方的偏好。",
  },
  {
    key: "probes",
    name: "聊天破冰",
    icon: MessagesSquare,
    desc: "生成开场问题，记录自然回复。",
  },
  {
    key: "observer",
    name: "观察代答",
    icon: ScanEye,
    desc: "从兴趣、审美和相处印象开始记录。",
  },
];
