// Main.as records the time of every click on the client (lastClick) and pretends one while a room waits
// (dummyClick). Host#heartBeatHandler and GameServer#checkMouseOperation compare against it.
export const DISCONNECT_TIME = 3 * 60 * 60 * 1000; // Main.DISCONNECT_TIME, CONFIG::LOCALE_TCN
export const DUEL_NO_OP_ALERT_TIME = 5 * 60 * 1000; // GameServer.DUEL_NO_OP_ALERT_TIME
export const DUEL_NO_OP_CLOSE_TIME = 8 * 60 * 1000; // GameServer.DUEL_NO_OP_CLOSE_TIME

let lastOperation = performance.now();

export function noteOperation() {
  lastOperation = performance.now();
}

/** Main#opetationCheck: true once no click was recorded for longer than `time` milliseconds. */
export function idleLongerThan(time) {
  return performance.now() - lastOperation > time;
}
