import { BrowserProvider } from 'ethers';
import { request } from './api.js';

export async function signInWithWallet(token) {
  if (!window.ethereum) throw new Error('Install MetaMask or open this page in a compatible wallet browser.');
  const provider = new BrowserProvider(window.ethereum);
  const signer = await provider.getSigner();
  const address = await signer.getAddress();
  const prefix = token ? '/auth/wallet/link' : '/auth/wallet';
  const challenge = await request(`${prefix}/challenge`, { method: 'POST', token, body: { address } });
  const signature = await signer.signMessage(challenge.message);
  return request(`${prefix}/verify`, { method: 'POST', token, body: { nonce: challenge.nonce, signature } });
}
