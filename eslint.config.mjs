import next from "eslint-config-next";

export default [
  ...next,
  { ignores: ["src/generated/**", ".next/**", ".local/**", "node_modules/**", "scripts/dist/**", "mobile/**", "desktop/**"] },
];
