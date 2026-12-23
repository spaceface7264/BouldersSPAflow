import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePhone,
  classifyIdentityCheck,
  productKind,
  ageInYears,
  membershipAgeRoute,
  buildOtherUserBody,
  buildOrderIdentity,
  choosePricedCustomerType,
  memberKey,
} from './registrationIdentity.js';

test('normalizePhone strips spaces, a leading zero, and plus', () => {
  assert.deepEqual(normalizePhone('+45', ' 12 34 56 78 '), { country: '45', number: '12345678' });
  assert.equal(normalizePhone('+45', ''), null);
});

test('classifyIdentityCheck lets an email hit win over a phone hit', () => {
  assert.equal(classifyIdentityCheck({ emailMatch: false, phoneMatch: false }), 'create');
  assert.equal(classifyIdentityCheck({ emailMatch: true, phoneMatch: true }), 'email_exists');
  assert.equal(classifyIdentityCheck({ emailMatch: false, phoneMatch: true }), 'phone_exists');
  assert.equal(classifyIdentityCheck({ unavailable: true }), 'unavailable');
});

test('productKind treats youth and ungdom as student/youth, not junior', () => {
  assert.equal(productKind({ id: 56, name: 'Medlemskab' }), 'junior');
  assert.equal(productKind({ id: 10, productLabels: [{ name: 'Junior' }] }), 'junior');
  assert.equal(productKind({ id: 135, name: 'Student Youth' }), 'studentYouth');
  assert.equal(productKind({ id: 10, productLabels: [{ name: 'Ungdom' }] }), 'studentYouth');
  assert.equal(productKind({ id: 134, name: 'Medlemskab' }), 'adult');
  assert.equal(productKind({ id: 134, name: 'Medlemskab', description: 'Se også Junior', externalDescription: 'Student' }), 'adult');
});

test('membership age routes', () => {
  assert.equal(ageInYears('2010-10-28', '2026-10-27'), 15);
  assert.deepEqual(membershipAgeRoute({ buyerAge: 40, productKind: 'junior' }), { action: 'junior_member_form' });
  assert.deepEqual(membershipAgeRoute({ buyerAge: 17, productKind: 'junior' }), { action: 'block', reason: 'buyer_under_18' });
  assert.deepEqual(membershipAgeRoute({ buyerAge: 17, productKind: 'studentYouth' }), { action: 'guardian_handoff' });
  assert.deepEqual(membershipAgeRoute({ buyerAge: 19, productKind: 'studentYouth' }), { action: 'continue' });
  assert.deepEqual(membershipAgeRoute({ buyerAge: 15, productKind: 'studentYouth' }), { action: 'block', reason: 'choose_junior' });
  assert.deepEqual(membershipAgeRoute({ buyerAge: 20, productKind: 'studentYouth' }), { action: 'continue' });
  assert.deepEqual(membershipAgeRoute({ buyerAge: 21, productKind: 'studentYouth' }), { action: 'student_id_required' });
  assert.deepEqual(membershipAgeRoute({ buyerAge: 17, productKind: 'adult' }), { action: 'block', reason: 'choose_student_youth' });
  assert.deepEqual(membershipAgeRoute({ buyerAge: 15, productKind: 'adult' }), { action: 'block', reason: 'choose_junior' });
  assert.deepEqual(membershipAgeRoute({ buyerAge: 30, productKind: 'adult' }), { action: 'continue' });
});

test('an empty customer-type catalogue uses the only priced type', () => {
  const only = [{ id: 1, productIds: [134, 538] }];
  assert.equal(choosePricedCustomerType(only, 538), 1);
  assert.equal(choosePricedCustomerType(only, 999), null);
  assert.equal(choosePricedCustomerType(only, null), 1);
  assert.equal(choosePricedCustomerType([{ id: 1, productIds: [] }], 538), 1);
  assert.equal(choosePricedCustomerType([], 538), null);
});

test('several priced types resolve only when the product is on exactly one', () => {
  const priced = [
    { id: 1, productIds: [134, 538] },
    { id: 4, productIds: [135, 538] },
  ];
  assert.equal(choosePricedCustomerType(priced, 134), 1);
  assert.equal(choosePricedCustomerType(priced, 538), null);
  assert.equal(choosePricedCustomerType(priced, 999), null);
});

test('a catch-all price list loses to the narrower list that also has the product', () => {
  const priced = [
    { id: 1, productIds: [134, 135, 538, 539] },
    { id: 8, productIds: [56, 538] },
    { id: 9, productIds: [135, 539] },
  ];
  assert.equal(choosePricedCustomerType(priced, 538), 8);
  assert.equal(choosePricedCustomerType(priced, 539), 9);
  assert.equal(choosePricedCustomerType(priced, 134), 1);
});

test('identical price lists fall back to the lowest customer type id', () => {
  const priced = [
    { id: 4, productIds: [538, 56] },
    { id: 1, productIds: [56, 538] },
  ];
  assert.equal(choosePricedCustomerType(priced, 538), 1);
});

test('otheruser body omits an empty junior email and never includes a password', () => {
  const body = buildOtherUserBody({
    member: { firstName: 'Aya', lastName: 'Nielsen', birthDate: '2014-04-02', email: '', phone: null },
    businessUnit: 1,
    customerType: 9,
    appId: 416,
    otherUserType: 'CHILD',
  });
  assert.equal(body.otherUserType, 'CHILD');
  assert.equal(body.customerType, 9);
  assert.equal(body.haveParentalConsent, true);
  assert.equal('password' in body, false);
  assert.equal('email' in body, false);
});

test('a 16-year-old member body includes their own email', () => {
  const body = buildOtherUserBody({
    member: { firstName: 'Noa', lastName: 'Nielsen', birthDate: '2010-01-02', email: 'noa@example.com', phone: null },
    businessUnit: 1,
    customerType: 4,
    appId: 416,
    otherUserType: 'CHILD',
  });
  assert.equal(body.email, 'noa@example.com');
});

test('order identity and member key', () => {
  assert.deepEqual(buildOrderIdentity({ payerId: 10, businessUnit: 1, memberId: 77, forOther: true }), {
    customer: 10,
    businessUnit: 1,
    source: 'join.boulders.dk',
    subscriptionUser: 77,
    buySubscriptionForOtherUser: true,
  });
  assert.equal(
    buildOrderIdentity({ payerId: 10, businessUnit: 1, memberId: null, forOther: false }).subscriptionUser,
    undefined,
  );
  assert.equal(memberKey({ payerId: 10, firstName: 'Aya', lastName: 'Nielsen', birthDate: '2014-04-02' }), '10|aya|nielsen|2014-04-02');
  assert.equal(memberKey({ payerId: 10, memberId: 77 }), 'existing:77');
});
