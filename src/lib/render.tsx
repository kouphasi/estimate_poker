import type { Context } from 'hono'
import type { Child } from 'hono/jsx'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { AppEnv } from '../env'
import { Layout } from '../views/Layout'

export function render(
  c: Context<AppEnv>,
  props: { title?: string; head?: Child; bodyClass?: string; status?: ContentfulStatusCode },
  children: Child,
) {
  return c.html(
    <Layout title={props.title} user={c.get('user')} flash={c.get('flash')} head={props.head} bodyClass={props.bodyClass}>
      {children}
    </Layout>,
    props.status ?? 200,
  )
}

/** 公開URLのオリジン（APP_URL があれば優先） */
export function appOrigin(c: Context<AppEnv>): string {
  const configured = c.env.APP_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  return new URL(c.req.url).origin
}
