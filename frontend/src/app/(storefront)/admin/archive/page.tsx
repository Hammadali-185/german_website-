import { AdminDashboard } from "@/components/admin/AdminDashboard";

export const metadata = { title: "Admin" };

export default function Page() {
  return <AdminDashboard initialSection="archive" />;
}
