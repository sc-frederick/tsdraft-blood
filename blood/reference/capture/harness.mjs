// Small data for the harness's own tests in blood/reference_tests.blood.
import { input, save } from "../save.mjs";

save("harness/small.txt", "one\ntwo\nthree\n");
save("harness/value.json", { a: 1, b: [1, { c: "x" }], d: null });
input("harness/packed.txt", "line\n".repeat(1000));
