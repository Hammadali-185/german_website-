import { AdminDashboard } from "@/components/admin/AdminDashboard";

export const metadata = { title: "Telefonbestellungen" };

export default function Page() {
  return <AdminDashboard initialSection="phone-orders" />;
}
