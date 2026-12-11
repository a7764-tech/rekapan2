import { connection } from "next/server";
import VerifyEmailClient from "./page-client";

export default async function VerifyEmailPage() {
  await connection();
  return <VerifyEmailClient />;
}
