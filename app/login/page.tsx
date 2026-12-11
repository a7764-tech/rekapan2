import { connection } from "next/server";
import LoginClient from "./page-client";

export default async function LoginPage() {
  await connection();
  return <LoginClient />;
}
