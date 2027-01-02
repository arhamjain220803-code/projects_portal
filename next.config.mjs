/** @type {import('next').NextConfig} */
const nextConfig = {
  // Optional separate build folder (lets a production build run while `npm run dev` uses .next).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // pdfkit loads its font metrics from disk at runtime, so it must not be bundled.
  serverExternalPackages: ["pdfkit", "exceljs", "@prisma/client", "bcryptjs", "pdf-to-img", "pdfjs-dist", "@napi-rs/canvas", "tesseract.js", "tesseract.js-core"],
  // Files read from disk at runtime (OCR engine + language data, PDF fonts) must be packaged with the
  // serverless functions on Vercel - they are not found by automatic file tracing.
  outputFileTracingIncludes: {
    "/api/**/*": [
      "./node_modules/tesseract.js/**/*",
      "./node_modules/tesseract.js-core/**/*",
      "./node_modules/@tesseract.js-data/eng/4.0.0_best_int/**/*",
      "./node_modules/pdfjs-dist/legacy/build/**/*",
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/wasm/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
  },
  experimental: {
    serverActions: { bodySizeLimit: "20mb" },
  },
};

export default nextConfig;
