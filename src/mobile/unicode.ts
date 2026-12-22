/**
 * O Node para telemóvel vem sem ICU: `normalize()` não separa os acentos e `localeCompare()`
 * compara códigos ("Zé" antes de "Álvaro"). Os jogos contam com os dois (no VanaWords, "agua" é
 * a palavra "Água"), por isso repõem-se aqui para as letras latinas.
 */

/** Letras latinas com acento → letra + acento. Calcula-se no build, onde há ICU. */
export function latinDecompositions(): [string, string][] {
  const out: [string, string][] = []
  for (const [from, to] of [[0xc0, 0x24f], [0x1e00, 0x1eff]]) {
    for (let c = from; c <= to; c++) {
      const s = String.fromCharCode(c)
      if (s.normalize('NFD') !== s && s.normalize('NFC') === s) out.push([s, s.normalize('NFD')])
    }
  }
  return out
}

export function makeUnicode(table: [string, string][]) {
  const split = new Map(table)
  const join = new Map(table.map(([a, b]) => [b, a]))
  const nfd = (s: string) => s.replace(/[\u00c0-\u024f\u1e00-\u1eff]/g, (c) => split.get(c) ?? c)
  /** Junta a letra aos acentos um a um (há letras com dois, como "ǘ"). */
  const nfc = (s: string) => nfd(s).replace(/[A-Za-z][\u0300-\u036f]+/g, (cluster) => {
    for (let end = cluster.length; end > 1; end--) {
      const whole = join.get(cluster.slice(0, end))
      if (whole) return whole + cluster.slice(end)
    }
    return cluster
  })
  const normalize = (s: string, form = 'NFC') => (form === 'NFD' || form === 'NFKD' ? nfd(s) : nfc(s))
  const key = (s: string) => nfd(s).replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const compare = (a: string, b: string) => {
    const x = key(a)
    const y = key(b)
    if (x !== y) return x < y ? -1 : 1
    return a === b ? 0 : a < b ? -1 : 1
  }
  return { normalize, compare }
}

/** Só mexe no motor se faltar mesmo o ICU. */
export function installUnicode(table: [string, string][]) {
  if ('\u00e9'.normalize('NFD').length === 2) return false
  const { normalize, compare } = makeUnicode(table)
  const define = (name: string, value: unknown) =>
    Object.defineProperty(String.prototype, name, { value, writable: true, configurable: true })
  define('normalize', function (this: string, form?: string) { return normalize(String(this), form) })
  define('localeCompare', function (this: string, other: string) { return compare(String(this), String(other)) })
  return true
}
