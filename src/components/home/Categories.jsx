import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { fadeUp, stagger, staggerChild, viewport } from "@/lib/animations";
import { cataloguePath, useCatalogue } from "@/lib/catalogue";

export default function Categories() {
  const { data, error, pending, reload } = useCatalogue("/categories");
  if (data?.length === 0) return null;
  return (
    <section className="overflow-hidden bg-white py-20 lg:py-28" id="categories" aria-labelledby="categories-title">
      <div className="mx-auto max-w-7xl px-5 sm:px-6 lg:px-8">
        <motion.div variants={fadeUp(0, 20)} initial="hidden" whileInView="visible" viewport={viewport("-80px")} className="mb-10">
          <h2 id="categories-title" className="section-title">Browse by Category</h2>
          <p className="section-subtitle mt-3">Pick a kind of meal and see every kit we have for it.</p>
        </motion.div>
        {error && <CatalogueError error={error} retry={reload} />}
        {pending && (
          <div role="status" aria-label="Loading categories" className="grid grid-cols-2 gap-4 sm:gap-5 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => <div key={index} className="shimmer aspect-[4/3] rounded-2xl" />)}
          </div>
        )}
        {data && (
          <motion.ul variants={stagger(0.05)} initial="hidden" whileInView="visible" viewport={viewport("-40px")} className="grid grid-cols-2 gap-4 sm:gap-5 lg:grid-cols-4">
            {data.map((category) => (
              <motion.li key={category.slug} variants={staggerChild}>
                <Link to={cataloguePath({ category: [category.slug] })} className="group relative block aspect-[4/3] overflow-hidden rounded-2xl bg-gray-800">
                  {category.image && <img src={category.image} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />}
                  <span className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
                  <span className="absolute inset-x-4 bottom-3 text-sm font-bold text-white sm:text-base">{category.name}</span>
                </Link>
              </motion.li>
            ))}
          </motion.ul>
        )}
      </div>
    </section>
  );
}
