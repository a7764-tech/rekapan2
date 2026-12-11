import { connection } from "next/server";
import MonthlyClient from "./page-client";

export default async function MonthlyPage() {
  await connection();
  return <MonthlyClient />;
}
