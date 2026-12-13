import { describe, it, expect } from "vitest";
import {
  detectLibrary,
  libraryComponent,
  versionBelow,
} from "@/lib/scanner/library-fingerprints";

describe("detectLibrary", () => {
  it.each([
    ["https://code.jquery.com/jquery-1.12.4.min.js", "jquery@1.12.4"],
    [
      "https://cdn.jsdelivr.net/npm/jquery@1.12.4/dist/jquery.min.js",
      "jquery@1.12.4",
    ],
    // cdnjs puts the version in a directory, which neither old copy read.
    [
      "https://cdnjs.cloudflare.com/ajax/libs/jquery/3.4.1/jquery.min.js",
      "jquery@3.4.1",
    ],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/lodash.js/4.17.15/lodash.min.js",
      "lodash@4.17.15",
    ],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/moment.js/2.29.1/moment.min.js",
      "moment@2.29.1",
    ],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/jqueryui/1.12.1/jquery-ui.min.js",
      "jquery-ui@1.12.1",
    ],
    ["https://code.jquery.com/ui/1.12.1/jquery-ui.min.js", null],
    [
      "https://unpkg.com/react@18.2.0/umd/react.production.min.js",
      "react@18.2.0",
    ],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/prism/1.25.0/prism.min.js",
      "prismjs@1.25.0",
    ],
    [
      "https://cdn.jsdelivr.net/npm/dompurify@2.3.6/dist/purify.min.js",
      "dompurify@2.3.6",
    ],
    // WordPress core versions its bundled libraries with ?ver=.
    [
      "https://example.com/wp-includes/js/jquery/jquery.js?ver=1.12.4-wp",
      "jquery@1.12.4",
    ],
    [
      "https://example.com/wp-includes/js/dist/vendor/lodash.min.js?ver=4.17.19",
      "lodash@4.17.19",
    ],
    // A package pinned by the CDN URL whose file is not named after it.
    [
      "https://cdn.jsdelivr.net/npm/alpinejs@3.10.0/dist/cdn.min.js",
      "alpinejs@3.10.0",
    ],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/alpinejs/3.10.0/cdn.min.js",
      "alpinejs@3.10.0",
    ],
    // The client-side libraries added for SI-11, each from the URL shapes the
    // site that loads it is likely to use.
    [
      "https://ajax.googleapis.com/ajax/libs/angularjs/1.8.2/angular.min.js",
      "angular@1.8.2",
    ],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/angular.js/1.6.9/angular.min.js",
      "angular@1.6.9",
    ],
    [
      "https://cdn.jsdelivr.net/npm/angular@1.7.9/angular.min.js",
      "angular@1.7.9",
    ],
    ["https://example.com/vendor/angular-1.5.8.min.js", "angular@1.5.8"],
    ["https://code.angularjs.org/1.8.2/angular.min.js", "angular@1.8.2"],
    [
      "https://cdn.ckeditor.com/4.16.2/standard/ckeditor.js",
      "ckeditor4@4.16.2",
    ],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/ckeditor/4.22.1/ckeditor.js",
      "ckeditor4@4.22.1",
    ],
    [
      "https://cdn.jsdelivr.net/npm/ckeditor4@4.20.0/ckeditor.js",
      "ckeditor4@4.20.0",
    ],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.13/js/select2.min.js",
      "select2@4.0.13",
    ],
    [
      "https://cdn.jsdelivr.net/npm/select2@4.1.0/dist/js/select2.full.min.js",
      "select2@4.1.0",
    ],
    ["https://example.com/js/select2-3.5.4.min.js", "select2@3.5.4"],
    [
      "https://cdn.datatables.net/1.10.21/js/jquery.dataTables.min.js",
      "datatables.net@1.10.21",
    ],
    [
      "https://cdn.datatables.net/v/dt/jq-3.7.0/dt-1.13.6/datatables.min.js",
      "datatables.net@1.13.6",
    ],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/datatables/1.10.20/js/jquery.dataTables.min.js",
      "datatables.net@1.10.20",
    ],
    [
      "https://cdn.jsdelivr.net/npm/datatables.net@1.13.6/js/jquery.dataTables.min.js",
      "datatables.net@1.13.6",
    ],
    [
      "https://cdn.jsdelivr.net/npm/swiper@8.4.5/swiper-bundle.min.js",
      "swiper@8.4.5",
    ],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/Swiper/6.8.4/swiper-bundle.min.js",
      "swiper@6.8.4",
    ],
    ["https://unpkg.com/swiper@4.5.1/dist/js/swiper.min.js", "swiper@4.5.1"],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/Chart.js/2.9.4/Chart.min.js",
      "chart.js@2.9.4",
    ],
    [
      "https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.js",
      "chart.js@4.4.0",
    ],
    [
      "https://unpkg.com/chart.js@2.8.0/dist/Chart.bundle.min.js",
      "chart.js@2.8.0",
    ],
    ["https://code.highcharts.com/9.3.2/highcharts.js", "highcharts@9.3.2"],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/highcharts/10.3.3/highcharts.js",
      "highcharts@10.3.3",
    ],
    [
      "https://cdn.jsdelivr.net/npm/highcharts@8.2.2/highcharts.js",
      "highcharts@8.2.2",
    ],
    ["https://cdn.socket.io/4.5.4/socket.io.min.js", "socket.io-client@4.5.4"],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/socket.io/2.3.0/socket.io.js",
      "socket.io-client@2.3.0",
    ],
    [
      "https://cdn.jsdelivr.net/npm/socket.io-client@4.7.2/dist/socket.io.min.js",
      "socket.io-client@4.7.2",
    ],
    ["https://cdn.socket.io/socket.io-1.7.3.js", "socket.io-client@1.7.3"],
    ["https://vjs.zencdn.net/7.20.3/video.min.js", "video.js@7.20.3"],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/video.js/7.14.2/video.min.js",
      "video.js@7.14.2",
    ],
    [
      "https://cdn.jsdelivr.net/npm/video.js@8.5.2/dist/video.min.js",
      "video.js@8.5.2",
    ],
    ["https://cdn.quilljs.com/1.3.6/quill.min.js", "quill@1.3.6"],
    [
      "https://cdnjs.cloudflare.com/ajax/libs/quill/1.3.7/quill.min.js",
      "quill@1.3.7",
    ],
    ["https://cdn.jsdelivr.net/npm/quill@2.0.2/dist/quill.js", "quill@2.0.2"],
  ])("reads %s as %s", (url, expected) => {
    const lib = detectLibrary(url);
    expect(lib ? libraryComponent(lib) : null).toBe(expected);
  });

  it.each([
    // momentum.js is not Moment.js.
    "/vendor/momentum-1.2.3.min.js",
    "https://unpkg.com/react-dom@18.2.0/umd/react-dom.production.min.js",
    "https://cdn.jsdelivr.net/npm/bootstrap-datepicker@1.9.0/dist/js/bootstrap-datepicker.min.js",
    "/wp-includes/js/jquery/jquery-migrate.min.js?ver=3.3.2",
    "/vendor/jquery.js",
    // A directory named after a library is not the library.
    "https://example.com/assets/bootstrap/3.2.0/init.js",
    "https://example.com/static/libs/prism/1.20.0/theme.js",
    // ?ver= outside WordPress core is a plugin's version or a cache key.
    "https://example.com/wp-content/plugins/x/js/bootstrap.min.js?ver=2.3.1",
    "https://example.com/js/jquery.min.js?ver=1.2.3",
    // Lookalikes of the SI-11 libraries: add-on packages, wrappers, other
    // major lines, and files that say nothing about a version.
    "https://cdnjs.cloudflare.com/ajax/libs/angular-material/1.2.5/angular-material.min.js",
    "https://example.com/js/angular-material-1.2.5.js",
    "https://code.angularjs.org/1.8.2/angular-route.min.js",
    "https://cdn.jsdelivr.net/npm/angular-route@1.8.2/angular-route.min.js",
    "https://cdn.jsdelivr.net/npm/@angular/core@16.2.0/bundles/core.umd.js",
    "https://example.com/js/angular.min.js",
    "https://cdn.ckeditor.com/ckeditor5/35.0.0/classic/ckeditor.js",
    "https://cdn.jsdelivr.net/npm/@ckeditor/ckeditor5-build-classic@35.0.0/build/ckeditor.js",
    "https://cdn.jsdelivr.net/npm/ckeditor4-react@4.0.0/dist/ckeditor.js",
    "https://example.com/assets/select2/select2-bootstrap-theme-0.1.0.js",
    "https://cdn.datatables.net/buttons/2.4.1/js/dataTables.buttons.min.js",
    "https://cdn.datatables.net/1.10.21/js/dataTables.bootstrap4.min.js",
    "https://cdn.jsdelivr.net/npm/swiper-react@1.0.0/swiper-react.js",
    "https://example.com/js/swiper-slider-2.1.0.js",
    "https://example.com/js/chart-2.0.1.js",
    "https://cdn.jsdelivr.net/npm/chartjs-plugin-datalabels@2.2.0/dist/chartjs-plugin-datalabels.min.js",
    "https://cdn.jsdelivr.net/npm/echarts@5.4.3/dist/echarts.min.js",
    "https://cdn.jsdelivr.net/npm/highcharts-angular@4.0.0/highcharts-angular.js",
    "https://code.highcharts.com/9.3.2/modules/exporting.js",
    "https://example.com/socket.io/socket.io.js",
    "https://cdn.jsdelivr.net/npm/socket.io-parser@4.2.4/build/esm/index.js",
    "https://cdn.jsdelivr.net/npm/sockjs-client@1.6.1/dist/sockjs.min.js",
    "https://cdn.jsdelivr.net/npm/videojs-contrib-hls@5.15.0/dist/videojs-contrib-hls.js",
    "https://example.com/api/video.json?v=1.2.3",
    "https://cdn.jsdelivr.net/npm/quill-image-resize-module@3.0.0/image-resize.min.js",
    "https://cdn.jsdelivr.net/npm/vue-quill-editor@3.0.6/dist/vue-quill-editor.js",
  ])("does not claim a library and version for %s", (url) => {
    expect(detectLibrary(url)).toBeNull();
  });

  it("does not read jQuery UI as jQuery", () => {
    expect(
      detectLibrary(
        "https://cdn.jsdelivr.net/npm/jquery-ui@1.13.2/dist/jquery-ui.min.js",
      )?.npmPackage,
    ).toBe("jquery-ui");
  });
});

describe("detectLibrary, new libraries", () => {
  it("keeps the display name and OSV package name for each", () => {
    expect(
      detectLibrary("https://cdn.socket.io/4.5.4/socket.io.min.js"),
    ).toEqual({
      name: "Socket.IO client",
      npmPackage: "socket.io-client",
      version: "4.5.4",
    });
    expect(
      detectLibrary("https://cdn.ckeditor.com/4.16.2/standard/ckeditor.js")
        ?.name,
    ).toBe("CKEditor 4");
    expect(
      detectLibrary(
        "https://cdn.datatables.net/1.10.21/js/jquery.dataTables.min.js",
      )?.name,
    ).toBe("DataTables");
  });
});

describe("versionBelow", () => {
  it("compares numerically, not as strings", () => {
    expect(versionBelow("1.9.0", "1.12.0")).toBe(true);
    expect(versionBelow("1.12.0", "1.9.0")).toBe(false);
    expect(versionBelow("3.5.0", "3.5.0")).toBe(false);
    expect(versionBelow("4.17", "4.17.21")).toBe(true);
  });

  it("sorts a prerelease below the release it leads to", () => {
    expect(versionBelow("1.2.3-beta.1", "1.2.3")).toBe(true);
    expect(versionBelow("2.0.0", "2.0.0-rc.1")).toBe(false);
    expect(versionBelow("2.0.0-rc.1", "2.0.0-rc.2")).toBe(true);
    expect(versionBelow("2.0.0-rc.10", "2.0.0-rc.9")).toBe(false);
    expect(versionBelow("1.0.0-alpha", "1.0.0-alpha.1")).toBe(true);
    expect(versionBelow("1.0.0-1", "1.0.0-alpha")).toBe(true);
    expect(versionBelow("1.2.3+build.5", "1.2.3")).toBe(false);
  });

  it("ignores a leading v", () => {
    expect(versionBelow("v1.2.3", "1.0.0")).toBe(false);
    expect(versionBelow("v1.2.3", "v1.2.4")).toBe(true);
  });
});
