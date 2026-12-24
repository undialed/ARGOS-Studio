import { Channel, invoke } from "@tauri-apps/api/core";
import { isTauri } from "./host";
import { Transport } from "../link/store";

export const ports = () => (isTauri ? invoke<string[]>("ports") : Promise.resolve([]));
type Packet = { line: string; time: number; stamp: number; error: boolean; interrupted: boolean };
export class Serial implements Transport {
  readonly demo = false;
  private stopped = false;
  private id = crypto.getRandomValues(new Uint32Array(1))[0];
  constructor(readonly name: string) {}
  async open(
    line: (s: string, age: number) => void,
    lost: (message: string) => void,
    interrupted: () => void,
  ) {
    const ui = new Channel<Packet>();
    let last = -200;
    ui.onmessage = (p) => {
      if (p.interrupted && !this.stopped) {
        this.stopped = true;
        interrupted();
      }
      if (p.error) return lost(p.line);
      if (!p.line) return;
      const age = Math.max(0, Date.now() - p.time);
      line(p.line, age);
      // Acknowledge native timestamps, never renew with the time at which a
      // backlogged UI happens to wake up. No JavaScript timer drives hardware.
      if (p.line.startsWith("T ") && age <= 300 && p.stamp - last >= 200) {
        last = p.stamp;
        void invoke("serial_seen", { id: this.id, stamp: p.stamp }).catch((e) => lost(String(e)));
      }
    };
    await invoke("serial_open", { id: this.id, name: this.name, ui });
  }
  write(line: string) {
    return invoke<void>("serial_write", { id: this.id, line });
  }
  stop() {
    this.stopped = true;
    return invoke<void>("serial_stop", { id: this.id });
  }
  close() {
    return invoke<void>("serial_close", { id: this.id });
  }
}
