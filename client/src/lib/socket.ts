import { io } from "socket.io-client";
import { API_BASE } from "./config";

export const socket = io(API_BASE, {
  autoConnect: false,
  transports: ["websocket"],
});

socket.on("connect_error", (err) => {
  console.error("socket connect_error:", err.message);
});
