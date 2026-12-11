import { connection } from "next/server";
import ResetPasswordClient from "./page-client";

export default async function ResetPasswordPage() {
  await connection();
  return <ResetPasswordClient />;
}
