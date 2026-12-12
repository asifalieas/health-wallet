import { randomBytes } from 'node:crypto';
import { getAddress, verifyMessage } from 'ethers';

export function normalizeAddress(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) return null;
  try { return getAddress(value).toLowerCase(); } catch { return null; }
}

export function createWalletAuth({ store, origin, chainId, now = Date.now }) {
  const domain = new URL(origin).host;
  return {
    async challenge(address, purpose = 'login', userId = null) {
      const nonce = randomBytes(16).toString('hex');
      const issuedAt = new Date(now());
      const expiresAt = new Date(now() + 5 * 60 * 1000);
      const statement = purpose === 'link'
        ? `Link this wallet to MedChain AI account ${String(userId)}.`
        : 'Sign in to MedChain AI. This signature does not send a transaction.';
      const message = `${domain} wants you to sign in with your Ethereum account:\n${getAddress(address)}\n\n${statement}\n\nURI: ${origin}\nVersion: 1\nChain ID: ${chainId}\nNonce: ${nonce}\nIssued At: ${issuedAt.toISOString()}\nExpiration Time: ${expiresAt.toISOString()}`;
      await store.createChallenge({ nonce, address, purpose, userId, message, expiresAt, origin, chainId });
      return { nonce, message, expiresAt, chainId };
    },
    async verify({ nonce, signature, purpose = 'login', userId = null }) {
      if (typeof nonce !== 'string' || !/^[a-f0-9]{32}$/.test(nonce) || typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return null;
      const challenge = await store.findChallenge(nonce, purpose, userId, new Date(now()));
      if (!challenge || challenge.origin !== origin || challenge.chainId !== chainId) return null;
      let recovered;
      try { recovered = verifyMessage(challenge.message, signature).toLowerCase(); } catch { return null; }
      if (recovered !== challenge.address) return null;
      // Atomic deletion: simultaneous or replayed submissions cannot reuse a signature.
      const consumed = await store.consumeChallenge(nonce, purpose, userId, new Date(now()));
      return consumed ? challenge.address : null;
    },
  };
}
