import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { Mail, Phone, MapPin, Send } from "lucide-react";
import PageHero from "@/components/ui/PageHero";
import { site } from "@/lib/site";

const details = [
  { icon: MapPin, title: "Address", text: site.address, color: "text-brand-green bg-brand-green/10 dark:bg-brand-green/20" },
  { icon: Phone, title: "Phone", text: site.supportPhone, color: "text-brand-orange bg-brand-orange/10 dark:bg-brand-orange/20" },
  { icon: Mail, title: "Email", text: site.supportEmail, color: "text-brand-green bg-brand-green/10 dark:bg-brand-green/20" },
].filter(({ text }) => text);

// Messages are handed to the visitor's own mail app. A support inbox API belongs to Phase 15.
function composeEmail(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const body = `${form.get("message")}\n\n${form.get("name")}\n${form.get("email")}`;
  window.location.href = `mailto:${site.supportEmail}?subject=${encodeURIComponent("FOODBOX enquiry")}&body=${encodeURIComponent(body)}`;
}

export default function ContactPage() {
  const containerVariants = {
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: {
        staggerChildren: 0.1,
      },
    },
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 20 },
    show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 100 } },
  };

  return (
    <div className="min-h-screen bg-white dark:bg-gray-950 pb-20">
      <PageHero
        title="Contact Us"
        subtitle="Questions, feedback, or help with an order."
        breadcrumbs={[{ label: "Contact Us" }]}
      />

      <div className="mx-auto max-w-7xl px-4 mt-16 lg:px-8">
        <motion.div
          variants={containerVariants}
          initial="hidden"
          animate="show"
          className="grid gap-12 lg:grid-cols-2 items-start"
        >
          {/* Left Column: Form Card */}
          <motion.div variants={itemVariants} className="relative group">
            {/* Ambient background glow */}
            <div className="absolute -inset-1 rounded-2xl bg-gradient-to-r from-brand-green/20 to-brand-orange/20 opacity-70 blur-xl group-hover:opacity-100 transition duration-500" />
            
            <form
              className="relative card-base space-y-6 p-8 md:p-10 border border-gray-100/50 dark:border-gray-800/50"
              onSubmit={composeEmail}
            >
              <div>
                <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Send Us a Message</h2>
                <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                  {site.supportEmail ? "This opens a message in your email app." : "Messaging isn't available yet. For an existing order, open it from your order history to see its status and options."}
                </p>
              </div>

              <fieldset disabled={!site.supportEmail} className="space-y-4 disabled:opacity-60">
                <div>
                  <label className="text-sm font-semibold text-gray-700 dark:text-gray-300" htmlFor="contact-name">Name</label>
                  <input
                    id="contact-name"
                    name="name"
                    autoComplete="name"
                    type="text"
                    required
                    className="mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-gray-900 focus:border-brand-green focus:ring-2 focus:ring-brand-green/20 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                    placeholder="Your name"
                  />
                </div>
                <div>
                  <label className="text-sm font-semibold text-gray-700 dark:text-gray-300" htmlFor="contact-email">Email</label>
                  <input
                    id="contact-email"
                    name="email"
                    autoComplete="email"
                    type="email"
                    required
                    className="mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-gray-900 focus:border-brand-green focus:ring-2 focus:ring-brand-green/20 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                    placeholder="you@email.com"
                  />
                </div>
                <div>
                  <label className="text-sm font-semibold text-gray-700 dark:text-gray-300" htmlFor="contact-message">Message</label>
                  <textarea
                    id="contact-message"
                    name="message"
                    maxLength={1500}
                    rows={4}
                    required
                    className="mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-gray-900 focus:border-brand-green focus:ring-2 focus:ring-brand-green/20 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                    placeholder="How can we help?"
                  />
                </div>
              </fieldset>

              <button type="submit" disabled={!site.supportEmail} className="btn-primary disabled:cursor-not-allowed disabled:opacity-50 w-full cursor-pointer py-3.5 flex items-center justify-center gap-2">
                <Send className="h-5 w-5" /> Send Message
              </button>
            </form>
          </motion.div>

          {/* Right Column: Contact Details */}
          <div className="space-y-6">
            {details.map((item) => (
              <motion.div
                key={item.title}
                variants={itemVariants}
                className="card-base flex gap-5 p-6 border border-gray-100/50 dark:border-gray-800/50 hover:shadow-card-hover hover:-translate-y-1 transition duration-300 group"
              >
                <div className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${item.color} group-hover:scale-110 transition duration-300`}>
                  <item.icon className="h-7 w-7" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-gray-900 dark:text-white">{item.title}</h3>
                  <p className="mt-1 text-base text-gray-600 dark:text-gray-300 font-medium">{item.text}</p>
                </div>
              </motion.div>
            ))}

            <motion.div variants={itemVariants} className="card-base space-y-3 p-6 border border-gray-100/50 dark:border-gray-800/50">
              <h3 className="text-lg font-bold text-gray-900 dark:text-white">Help with an order</h3>
              <p className="text-sm text-gray-600 dark:text-gray-300">Sign in to follow an order, cancel it while it is still eligible, or download a receipt.</p>
              <div className="flex flex-wrap gap-3">
                <Link to="/dashboard" className="btn-secondary">Order history</Link>
                <Link to="/track" className="btn-secondary">Track an order</Link>
              </div>
            </motion.div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
