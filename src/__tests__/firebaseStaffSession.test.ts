import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { initializeApp, deleteApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getApp } from 'firebase-admin/app';
import { describe, expect, it, vi } from 'vitest';
import { app } from '../../server';
import { createFirestoreOutboxClient } from '../services/firestoreWhatsAppOutbox';

const projectId = 'demo-paanagam-pos';
const authEmulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const firestoreEmulator = process.env.FIRESTORE_EMULATOR_HOST;
const loopback = /^(127\.0\.0\.1|localhost):\d+$/;

describe.skipIf(!loopback.test(authEmulator ?? '') || !loopback.test(firestoreEmulator ?? ''))(
  'Firebase staff session exchange (emulators only)',
  () => {
    it('uses the staff outlet and revalidates revocation and disabled accounts', async () => {
      const server = http.createServer(app);
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected a local HTTP address.');
      const base = 'http://127.0.0.1:' + address.port;
      const suffix = randomUUID();
      const browser = initializeApp({ projectId, apiKey: 'demo-key' }, suffix);
      vi.stubEnv('POS_PROCUREMENT_ENABLED', 'true');
      vi.stubEnv('POS_SHARED_REHEARSAL_ENABLED', 'true');
      try {
        const auth = getAuth(browser);
        connectAuthEmulator(auth, 'http://' + authEmulator, { disableWarnings: true });
        const google = GoogleAuthProvider.credential(JSON.stringify({
          sub: suffix, email: suffix + '@example.test', email_verified: true,
        }));
        const { user } = await signInWithCredential(auth, google);
        const db = createFirestoreOutboxClient(projectId, '(default)');
        const branchId = 'branch_' + suffix;
        const exchange = (idToken: string, role = 'CASHIER') => fetch(base + '/api/auth/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken, branchId: 'other_branch', role, uid: 'another_user' }),
        });
        const idToken = await user.getIdToken();
        expect((await exchange('invalid')).status).toBe(401);
        expect((await exchange(idToken)).status).toBe(403);
        const batch = db.batch();
        batch.set(db.doc('branches/' + branchId), { id: branchId, active: true });
        batch.set(db.doc('users/' + user.uid), { uid: user.uid, role: 'OWNER', active: true, branchId });
        await batch.commit();
        const issued = await exchange(idToken);
        expect(issued.status).toBe(200);
        const session = await issued.json();
        expect(session).toMatchObject({ uid: user.uid, role: 'OWNER', branchId });
        const call = (outlet: string, token = session.token) => fetch(base +
          '/api/pos/procurement?branchId=' + outlet, { headers: { Authorization: 'Bearer ' + token } });
        expect((await call('other_branch')).status).toBe(403);
        expect((await call(branchId)).status).toBe(200);

        const admin = getAdminAuth(getApp('paanagam-pos-auth'));
        await delay(1100);
        await admin.revokeRefreshTokens(user.uid);
        expect((await call(branchId)).status).toBe(401);
        expect((await exchange(idToken)).status).toBe(401);
        await admin.updateUser(user.uid, { disabled: true });
        expect((await exchange(idToken)).status).toBe(401);

        const cashierGoogle=GoogleAuthProvider.credential(JSON.stringify({
          sub:'cashier-'+suffix,email:'cashier-'+suffix+'@example.test',email_verified:true,
        }));
        const {user:cashier}=await signInWithCredential(auth,cashierGoogle);
        await db.doc('users/'+cashier.uid).set({uid:cashier.uid,role:'CASHIER',active:true,branchId});
        const renewed=await exchange(await cashier.getIdToken(true),'OWNER');
        expect(renewed.status).toBe(200);
        const cashierSession=await renewed.json();
        expect(cashierSession).toMatchObject({uid:cashier.uid,role:'CASHIER',branchId});
        const checkoutRequest=(outlet:string,action:string,input?:unknown)=>fetch(base+'/api/pos/rehearsal',{
          method:'POST',headers:{Authorization:'Bearer '+cashierSession.token,'Content-Type':'application/json'},
          body:JSON.stringify({branchId:outlet,action,input}),
        });
        expect((await checkoutRequest(branchId,'SET_GST_MODE',{mode:'STANDARD'})).status).toBe(409);
        expect((await checkoutRequest('other_branch','CONTEXT')).status).toBe(403);
        const shiftId='shift-'+suffix;
        const shift=db.doc('shifts/'+shiftId);
        await shift.set({branchId,cashierUid:cashier.uid,status:'CLOSED'});
        expect((await checkoutRequest(branchId,'CONTEXT')).status).toBe(409);
        await shift.update({status:'OPEN'});
        const context=await checkoutRequest(branchId,'CONTEXT');
        expect(context.status).toBe(200);
        expect(await context.json()).toMatchObject({scope:{uid:cashier.uid,branchId,shiftId}});
      } finally {
        vi.unstubAllEnvs();
        await deleteApp(browser);
        await new Promise<void>(resolve => server.close(() => resolve()));
      }
    }, 25000);
  }
);
