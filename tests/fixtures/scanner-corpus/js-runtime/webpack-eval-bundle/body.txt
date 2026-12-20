(self["webpackChunkapp"] = self["webpackChunkapp"] || []).push([
  ["main"],
  {
    "./src/index.js": (module, exports) => {
      eval(
        "console.log('boot');\n//# sourceURL=webpack-internal:///./src/index.js\n",
      );
    },
    "./src/util.js": (module, exports) => {
      eval("exports.x = 1;\n//# sourceURL=webpack-internal:///./src/util.js\n");
    },
  },
]);
