"use client";

import { io, type Socket } from "socket.io-client";
import { publicSocketUrl } from "./public-url";

export function socketUrl() {
  return publicSocketUrl();
}

type StaticAuth = { ticket?: string; trackingToken?: string };
type DynamicAuth = { getAuth: () => Promise<StaticAuth> };

export function openSocket(auth: StaticAuth | DynamicAuth) {
  return io(socketUrl(), {
    auth:
      "getAuth" in auth
        ? (callback) => {
            void auth
              .getAuth()
              .then((payload) => callback(payload))
              .catch(() => callback({}));
          }
        : auth,
    withCredentials: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 800,
    reconnectionDelayMax: 8000,
    timeout: 12000,
    transports: ["websocket", "polling"],
  });
}

export type LiveSocket = Socket;

export function rememberEvent(seen: Set<string>, eventId: string) {
  if (!eventId || seen.has(eventId)) return false;
  seen.add(eventId);
  if (seen.size > 200) {
    const first = seen.values().next().value;
    if (first) seen.delete(first);
  }
  return true;
}
