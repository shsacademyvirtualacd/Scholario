/**
 * Centralized Single Source of Truth for Standard Tuition Fee Formatting
 */

export interface FeeCalculationInput {
  base_fee: number;
}

export interface FeeCalculationResult {
  base_fee: number;
  payable_amount: number;
  formatted_base_fee: string;
  formatted_payable_amount: string;
  explanation_label: string;
}

export function computePayableFee(input: FeeCalculationInput): FeeCalculationResult {
  const base_fee = Math.max(0, Math.round(Number(input.base_fee) || 0));

  return {
    base_fee,
    payable_amount: base_fee,
    formatted_base_fee: `PKR ${base_fee.toLocaleString()}`,
    formatted_payable_amount: `PKR ${base_fee.toLocaleString()}`,
    explanation_label: `Standard tuition fee: PKR ${base_fee.toLocaleString()}`,
  };
}
