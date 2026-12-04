export function sipFutureValue(monthlyContribution: number, annualReturnPercent: number, months: number): number {
  validateInputs(monthlyContribution, annualReturnPercent, months);
  const monthlyRate = annualReturnPercent / 100 / 12;
  if (monthlyRate === 0) return monthlyContribution * months;
  return monthlyContribution * ((Math.pow(1 + monthlyRate, months) - 1) / monthlyRate) * (1 + monthlyRate);
}

export function monthlySipNeeded(targetAmount: number, annualReturnPercent: number, months: number): number {
  validateInputs(targetAmount, annualReturnPercent, months);
  if (months === 0) return targetAmount;
  const monthlyRate = annualReturnPercent / 100 / 12;
  if (monthlyRate === 0) return targetAmount / months;
  const annuityFactor = ((Math.pow(1 + monthlyRate, months) - 1) / monthlyRate) * (1 + monthlyRate);
  return targetAmount / annuityFactor;
}

export function sipGap(targetAmount: number, monthlyContribution: number, annualReturnPercent: number, months: number): number {
  const required = monthlySipNeeded(targetAmount, annualReturnPercent, months);
  return Math.max(0, required - monthlyContribution);
}

function validateInputs(amount: number, ratePercent: number, months: number): void {
  if (!Number.isFinite(amount) || amount < 0) throw new RangeError('Amount must be finite and non-negative');
  if (!Number.isFinite(ratePercent) || ratePercent < 0) throw new RangeError('Annual return must be finite and non-negative');
  if (!Number.isInteger(months) || months < 0) throw new RangeError('Months must be a non-negative integer');
}
