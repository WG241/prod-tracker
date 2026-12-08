import type { Actor } from '../auth/owner-write.ts'
import { AuthFailure } from '../auth/errors.ts'
import { databaseClock } from '../db.ts'
import { effective } from '../line-manager/scope.ts'
import type { Tx } from '../business-director/scope.ts'
export async function executivePrincipal(tx: Tx, { context, sessionId }: Actor) {
  const at = await databaseClock(tx)
  const session = await tx.authSession.findFirst({ where: { id: sessionId, userId: context.user.id, expiresAt: { gt: at } } })
  const person = await tx.user.findUnique({ where: { id: context.user.id }, include: { authIdentity: true, assignments: { where: effective(at), take: 2 } } })
  if (!session || person?.accountStatus !== 'ACTIVE' || !person.authIdentity?.provisionedAt || person.assignments.length !== 1
    || person.authIdentity.email !== person.email.trim().toLowerCase() || person.email.trim().toLowerCase() !== context.user.email.trim().toLowerCase()) throw new AuthFailure('SESSION_REQUIRED', 401)
  const assignment = person.assignments[0]
  if (assignment.role !== 'EXECUTIVE' || context.role !== 'EXECUTIVE' || assignment.businessId || assignment.unitId || assignment.managerId
    || context.businessId || context.unitId) throw new AuthFailure('FORBIDDEN', 403)
  return { at, expiresAt: session.expiresAt, assignment }
}
