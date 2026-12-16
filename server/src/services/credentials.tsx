import { prisma } from '../lib/prisma.js';
import { decryptSecret, encryptSecret, secretHint } from '../security/crypto.js';

const context = (endpointId: string) => `endpoint-credential:${endpointId}`;

export async function storeEndpointCredential(endpointId: string, secret: string, savedBy: { name: string | null; email: string }): Promise<void> {
  const who = { name: savedBy.name, email: savedBy.email };
  const enc = encryptSecret(secret, context(endpointId));
  await prisma.providerCredential.upsert({
    where: { endpointId },
    create: { endpointId, ...enc, hint: secretHint(secret), ...who },
    update: { ...enc, hint: secretHint(secret), rotatedAt: new Date(), ...who },
  });
}

/** Decrypt a seller credential for an outbound call. Never log or return the result to clients. */
export async function loadEndpointCredential(endpointId: string): Promise<string | undefined> {
  const cred = await prisma.providerCredential.findUnique({ where: { endpointId } });
  if (!cred) return undefined;
  return decryptSecret(cred, context(endpointId));
}
