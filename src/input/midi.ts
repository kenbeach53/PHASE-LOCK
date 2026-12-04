import { tapAtPerf } from './taps';

/** Web MIDI: any note-on from any connected device (e-drum kit, pad controller) is a tap. */
export class Midi {
  enabled = false;
  devices: string[] = [];
  onDevices: ((names: string[]) => void) | null = null;
  private access: MIDIAccess | null = null;

  static supported(): boolean {
    return typeof navigator.requestMIDIAccess === 'function';
  }

  async enable(): Promise<string[]> {
    if (!Midi.supported()) throw new Error('Web MIDI is not available in this browser.');
    this.access = await navigator.requestMIDIAccess();
    this.bind();
    this.access.onstatechange = () => this.bind();
    this.enabled = true;
    return this.devices;
  }

  disable(): void {
    if (this.access) {
      for (const input of this.access.inputs.values()) input.onmidimessage = null;
      this.access.onstatechange = null;
    }
    this.enabled = false;
  }

  private bind(): void {
    if (!this.access) return;
    const names: string[] = [];
    for (const input of this.access.inputs.values()) {
      input.onmidimessage = (e: MIDIMessageEvent) => {
        const d = e.data;
        if (!d || d.length < 3) return;
        if ((d[0] & 0xf0) === 0x90 && d[2] > 0) tapAtPerf(e.timeStamp, 'midi', d[2] / 127);
      };
      names.push(input.name ?? 'MIDI input');
    }
    this.devices = names;
    this.onDevices?.(names);
  }
}

export const midi = new Midi();
