export const SPEC = /^(@[a-z0-9~][\w.-]*\/)?[a-z0-9~][\w.-]*(@[\w.^~-]+)?$/i

export const validSpec = (value: string): boolean =>
  SPEC.test(value) && !/\.(tgz|tar|gz)$/i.test(value)
