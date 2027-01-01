import { Link } from "react-router-dom";
import { Truck } from "lucide-react";
import PageHero from "@/components/ui/PageHero";
import { useAuth } from "@/context/auth-context";

export default function DeliveryHomePage() {
  const { user } = useAuth();
  return (
    <div className="min-h-screen bg-brand-cream pb-20 dark:bg-gray-950 dark:text-gray-100">
      <PageHero title="Delivery" subtitle={`Signed in as ${user.name}.`} breadcrumbs={[{ label: "Delivery" }]} />
      <div className="mx-auto max-w-2xl px-4 py-12">
        <div className="card-base p-8 text-center">
          <Truck className="mx-auto h-10 w-10 text-brand-orange" aria-hidden="true" />
          <h2 className="mt-4 text-xl font-extrabold">Delivery partner portal</h2>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">Open your delivery partner portal to manage availability, assigned deliveries, optional live location sharing, and cash handovers.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link to="/delivery-agent" className="btn-primary">Open delivery portal</Link>
            <Link to="/dashboard/security" className="btn-secondary">Account security</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
