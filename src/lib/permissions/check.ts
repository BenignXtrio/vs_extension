import type { Permission } from './catalog'
import { getGrants } from './store'

export async function missingPermissions(
  userId: string,
  needed: readonly Permission[],
): Promise<Permission[]> {
  const granted = await getGrants(userId)
  return needed.filter((permission) => !granted.has(permission))
}
