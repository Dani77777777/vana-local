/** Substituto de `next/link` (React Router) para os ficheiros copiados do site. */
import type { AnchorHTMLAttributes, ReactNode } from 'react'
import { Link as RouterLink } from 'react-router'
import { mapSiteHref } from './site-routes'

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string; children?: ReactNode; prefetch?: boolean }

export default function Link({ href, prefetch: _prefetch, ...rest }: Props) {
  return <RouterLink to={mapSiteHref(href) ?? href} {...rest} />
}
