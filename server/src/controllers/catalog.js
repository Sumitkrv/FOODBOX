import { sendData } from "../utils/response.js";

export function catalogController(catalog) {
  const params = (res) => res.locals.params;
  const query = (res) => res.locals.query;
  return {
    async listCategories(req, res) {
      sendData(res, await catalog.listCategories());
    },
    async listProducts(req, res) {
      const { data, meta } = await catalog.listProducts(query(res));
      sendData(res, data, meta);
    },
    async suggestions(req, res) {
      sendData(res, await catalog.suggestions(query(res)));
    },
    async listCollections(req, res) {
      sendData(res, await catalog.listCollections());
    },
    async getProduct(req, res) {
      sendData(res, await catalog.getProduct(params(res).slug));
    },
    async related(req, res) {
      sendData(res, await catalog.related(params(res).slug, query(res)));
    },
    async availability(req, res) {
      sendData(res, await catalog.availability(params(res).slug, res.locals.body));
    },
    async quote(req, res) {
      sendData(res, await catalog.quote(params(res).slug, res.locals.body));
    },
    async listReviews(req, res) {
      const { data, meta } = await catalog.listReviews(params(res).slug, query(res).cursor);
      sendData(res, data, meta);
    },
    async listPlans(req, res) {
      const { data, meta } = await catalog.listPlans(query(res));
      sendData(res, data, meta);
    },
  };
}
