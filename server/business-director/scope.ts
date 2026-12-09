import type { Prisma } from '../../src/generated/prisma/client.ts'
import type { Actor } from '../auth/owner-write.ts'
import { AuthFailure } from '../auth/errors.ts'
import { databaseClock } from '../db.ts'
import { effective } from '../line-manager/scope.ts'

export type Tx = Prisma.TransactionClient
export async function directorPrincipal(tx: Tx, { context, sessionId }: Actor) {
  const at = await databaseClock(tx)
  const session = await tx.authSession.findFirst({ where: { id: sessionId, userId: context.user.id, expiresAt: { gt: at } } })
  if (!session) throw new AuthFailure('SESSION_REQUIRED', 401)
  const person = await tx.user.findUnique({ where: { id: context.user.id }, include: {
    authIdentity: true, assignments: { where: effective(at), take: 2, include: { business: true } },
  } })
  const assignment = person?.assignments.length === 1 ? person.assignments[0] : null
  const business = assignment?.business
  if (context.role !== 'BUSINESS_DIRECTOR' || person?.accountStatus !== 'ACTIVE' || !person.authIdentity?.provisionedAt
    || person.authIdentity.email !== person.email.trim().toLowerCase() || person.email.trim().toLowerCase() !== context.user.email.trim().toLowerCase()
    || assignment?.role !== 'BUSINESS_DIRECTOR' || !business || business.archivedAt || business.id !== context.businessId) throw new AuthFailure('FORBIDDEN', 403)
  return { at, business, expiresAt: session.expiresAt, assignment }
}
