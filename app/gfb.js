import { createSessionToken, hashPassword, rolePermissions, verifyPassword } from '../lib/admin-auth.js';

// Run this in a temporary script or server action to get the hash for "karim"
async function generateHash() {
  const hash = await hashPassword('karim');
  console.log('Hashed Password:', hash);
}

generateHash();