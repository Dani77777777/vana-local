/**
 * Substituto de `next/font/google` para os ficheiros copiados do site (VanaWords).
 * Sem internet não há Google Fonts: as mesmas fontes vêm dos pacotes @fontsource
 * (instaladas com a app) e cada função devolve o `className` que o site usava.
 */
import '@fontsource/newsreader/500.css'
import '@fontsource/newsreader/600.css'
import '@fontsource/newsreader/500-italic.css'
import '@fontsource/newsreader/600-italic.css'
import '@fontsource/source-sans-3/400.css'
import '@fontsource/source-sans-3/600.css'
import '@fontsource/source-sans-3/700.css'
import '@fontsource/source-sans-3/800.css'
import './next-font-google.css'

interface FontResult { className: string; style: { fontFamily: string } }
const font = (className: string, family: string) => (_opts?: unknown): FontResult => ({ className, style: { fontFamily: family } })

export const Newsreader = font('vl-font-newsreader', "'Newsreader', serif")
export const Source_Sans_3 = font('vl-font-source-sans-3', "'Source Sans 3', sans-serif")
