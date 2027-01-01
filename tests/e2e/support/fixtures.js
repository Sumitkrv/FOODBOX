export const appPort = 5273;
export const apiPort = 4273;
export const origin = `http://localhost:${appPort}`;
export const googlePort = 4373;
// A second copy of the API and the website with online payment on, against a stand-in for Razorpay.
export const payAppPort = 5274;
export const payApiPort = 4274;
export const payOrigin = `http://localhost:${payAppPort}`;
export const gatewayPort = 4374;
export const mailFolder = "node_modules/.cache/e2e-mail";
export const databaseName = "foodbox_e2e";
export const password = "A local browser test password";
export const accounts = {
  admin: "admin@foodbox.example.test",
  buyer: "buyer@foodbox.example.test",
  tracker: "tracker@foodbox.example.test",
  dashboard: "dashboard@foodbox.example.test",
  visitor: "visitor@foodbox.example.test",
  agent: "agent@foodbox.example.test",
  returning: "returning@foodbox.example.test",
  forgetful: "forgetful@foodbox.example.test",
  devices: "devices@foodbox.example.test",
  profile: "profile@foodbox.example.test",
  stock: "stock@foodbox.example.test",
  merging: "merging@foodbox.example.test",
  limited: "limited@foodbox.example.test",
  twodevices: "twodevices@foodbox.example.test",
  saver: "saver@foodbox.example.test",
  bargain: "bargain@foodbox.example.test",
  expired: "expired@foodbox.example.test",
  launch: "launch@foodbox.example.test",
  leaving: "leaving@foodbox.example.test",
  arriving: "arriving@foodbox.example.test",
  lostreply: "lostreply@foodbox.example.test",
  basket: "basket@foodbox.example.test",
  ...Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`pay${index + 1}`, `pay${index + 1}@foodbox.example.test`])),
  // One customer for each order test, and a second one where two are compared.
  ...Object.fromEntries([...Array.from({ length: 8 }, (_, index) => `orders${index + 1}`), "orders6b"].map((name) => [name, `${name}@foodbox.example.test`])),
  // One customer for each checkout test, and a second one where two compete.
  ...Object.fromEntries([...Array.from({ length: 20 }, (_, index) => `checkout${index + 1}`), "checkout6b", "checkout11b"].map((name) => [name, `${name}@foodbox.example.test`])),
};
