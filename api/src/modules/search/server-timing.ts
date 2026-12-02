/**
 * Medición por etapas de una petición, para la cabecera Server-Timing
 * (visible en el navegador: Red -> Timing). Coste despreciable.
 */
export class ServerTiming {
  private readonly entries: { name: string; ms: number }[] = [];

  /** Mide una promesa y la devuelve tal cual. */
  async time<T>(name: string, work: Promise<T> | (() => Promise<T>)): Promise<T> {
    const t0 = performance.now();
    try {
      return await (typeof work === 'function' ? work() : work);
    } finally {
      this.add(name, performance.now() - t0);
    }
  }

  add(name: string, ms: number): void {
    this.entries.push({ name, ms });
  }

  header(): string {
    return this.entries.map((e) => `${e.name};dur=${e.ms.toFixed(1)}`).join(', ');
  }
}
