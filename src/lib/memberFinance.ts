import supabase from "../config/supabaseClient";

export type MemberPaymentRequest = {
  id: string; member_id: string; title: string; description: string; category: "dues" | "fine" | "other";
  amount: number; due_date: string; created_at: string; created_by: string | null; updated_at: string;
  cancelled_at: string | null; cancellation_reason: string | null;
};
export type MemberPayment = {
  id: string; request_id: string; amount: number; payment_date: string; method: string | null; reference: string | null;
  recorded_at: string; recorded_by: string | null; voided_at: string | null; void_reason: string | null;
};
export type FinanceMember = { user_id: string; name: string | null; email: string | null };
export type PaymentStatus = "Outstanding" | "Partially paid" | "Paid" | "Cancelled";

export function chapterToday(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (key: string) => parts.find(p => p.type === key)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export function paymentBalance(request: MemberPaymentRequest, payments: MemberPayment[]) {
  const paidCents = payments.filter(p => p.request_id === request.id && !p.voided_at).reduce((sum, p) => sum + Math.round(p.amount * 100), 0);
  return { paid: paidCents / 100, remaining: (Math.round(request.amount * 100) - paidCents) / 100 };
}
export function paymentStatus(request: MemberPaymentRequest, payments: MemberPayment[]): PaymentStatus {
  if (request.cancelled_at) return "Cancelled";
  const { paid, remaining } = paymentBalance(request, payments);
  return remaining <= 0 ? "Paid" : paid > 0 ? "Partially paid" : "Outstanding";
}
export function formatFinanceDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export async function getPaymentRequests(memberId?: string) {
  const rows: MemberPaymentRequest[] = [];
  for (let offset = 0; ; offset += 500) {
    let query = supabase.from("member_payment_requests").select("*").order("due_date").order("id").range(offset, offset + 499);
    if (memberId) query = query.eq("member_id", memberId);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    rows.push(...data.map(row => ({ ...row, amount: Number(row.amount) }) as MemberPaymentRequest));
    if (data.length < 500) return rows;
  }
}
export async function getMemberPayments() {
  const rows: MemberPayment[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from("member_payments").select("*").order("recorded_at").order("id").range(offset, offset + 499);
    if (error) throw new Error(error.message);
    rows.push(...data.map(row => ({ ...row, amount: Number(row.amount) }) as MemberPayment));
    if (data.length < 500) return rows;
  }
}
export async function getActiveBrothers() {
  const { data: roles, error: roleError } = await supabase.from("user_roles").select("user_id").eq("role_slug", "brother");
  if (roleError) throw new Error(roleError.message);
  if (!roles.length) return [];
  const { data, error } = await supabase.from("profiles").select("user_id,name,email").eq("status", "active").in("user_id", roles.map(r => r.user_id)).order("name");
  if (error) throw new Error(error.message);
  return data as FinanceMember[];
}
export async function createPaymentRequest(input: { id: string; memberId: string; title: string; description: string; category: string; amount: number; dueDate: string }) {
  const { error } = await supabase.rpc("create_member_payment_request", { p_id: input.id, p_member_id: input.memberId,
    p_title: input.title, p_description: input.description, p_category: input.category, p_amount: input.amount, p_due_date: input.dueDate });
  if (error) throw new Error(error.message);
}
export async function recordPayment(input: { id: string; requestId: string; amount: number; paymentDate: string; method: string; reference: string }) {
  const { error } = await supabase.rpc("record_member_payment", { p_id: input.id, p_request_id: input.requestId,
    p_amount: input.amount, p_payment_date: input.paymentDate, p_method: input.method, p_reference: input.reference });
  if (error) throw new Error(error.message);
}
export async function cancelPaymentRequest(request: MemberPaymentRequest, reason: string) {
  const { error } = await supabase.rpc("cancel_member_payment_request", { p_id: request.id, p_updated_at: request.updated_at, p_reason: reason });
  if (error) throw new Error(error.message);
}
export async function voidMemberPayment(payment: MemberPayment, reason: string) {
  const { error } = await supabase.rpc("void_member_payment", { p_id: payment.id, p_reason: reason });
  if (error) throw new Error(error.message);
}
