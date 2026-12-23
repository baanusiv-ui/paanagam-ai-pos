export function parseLoyaltySummary(row, now = Date.now()) {
  if (row === null) return null;
  const { businessDay, members, redemptions, customers, returningCustomers } = row;
  if (
    typeof businessDay !== 'string' ||
    !/^\d{4}-\d\d-\d\d$/.test(businessDay) ||
    new Date(businessDay).toISOString().slice(0, 10) !== businessDay ||
    businessDay >= new Date(now + 330 * 60000).toISOString().slice(0, 10) ||
    ![members, redemptions, customers, returningCustomers].every((v) => Number.isSafeInteger(v) && v >= 0) ||
    returningCustomers > customers
  ) {
    throw Error('Invalid loyalty summary');
  }
  return { businessDay, members, redemptions, customers, returningCustomers };
}
