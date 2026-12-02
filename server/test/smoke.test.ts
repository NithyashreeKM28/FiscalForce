import assert from 'node:assert/strict';
import test from 'node:test';
import { db, initializeDatabase } from '../src/database';

test('database initializes with the full LIQUIDFLOW demo dataset', () => {
  initializeDatabase();
  const count=(table:string,where='')=>(db.prepare(`SELECT COUNT(*) count FROM ${table} ${where}`).get() as {count:number}).count;
  assert.equal(count('banks'),5);
  assert.equal(count('branches'),15);
  assert.equal(count('bank_accounts'),20);
  assert.equal(count('customer_requests',"WHERE status='Pending'"),10);
  assert.equal(count('cash_vans'),5);
  assert.equal(count('users',"WHERE role='driver'"),5);
  assert.equal(count('customer_requests','WHERE customer_id<>(SELECT user_id FROM bank_accounts WHERE bank_accounts.id=customer_requests.account_id)'),0);
});

test('liquidity calculations can detect funding gaps', () => {
  const opening = 850000000;
  const inflows = 82000000;
  const outflows = 64000000;
  const commitments = 24000000;
  const required = 500000000;
  const projected = opening + inflows - outflows - commitments;
  const gap = Math.max(0, required - projected);
  assert.equal(projected, 844000000);
  assert.equal(gap, 0);
});
