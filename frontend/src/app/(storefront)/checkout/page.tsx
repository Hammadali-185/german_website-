import { CheckoutFlow } from "@/components/checkout/CheckoutFlow";
import { loadRestaurant } from "@/lib/catalog";
import { paymentMethods } from "@/server/services/payments/payments.service";

export const metadata = { title: "Kasse" };

export default async function CheckoutPage() {
  const restaurant = await loadRestaurant();
  return <CheckoutFlow restaurant={restaurant} initialMethods={paymentMethods()} />;
}
