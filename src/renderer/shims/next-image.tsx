/** Substituto de `next/image` para os ficheiros copiados do site: um <img> normal. */
import type { ImgHTMLAttributes } from 'react'

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & { src: string | { src: string }; priority?: boolean; fill?: boolean; quality?: number; unoptimized?: boolean }

export default function Image({ src, priority: _p, fill, quality: _q, unoptimized: _u, style, ...rest }: Props) {
  const url = typeof src === 'string' ? src : src.src
  return <img src={url} style={fill ? { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', ...style } : style} {...rest} />
}
