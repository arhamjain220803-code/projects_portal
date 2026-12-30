/** @type {import('next').NextConfig} */
const nextConfig = {
  // Optional separate build folder (lets a production build run while `npm run dev` uses .next).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // pdfkit loads its font metrics from disk at runtime, so it must not be bundled.
  serverExternalPackages: ["pdfkit", "exceljs", "@prisma/client", "bcryptjs", "pdf-to-img", "pdfjs-dist", "@napi-rs/canvas", "tesseract.js", "tesseract.js-core"],
  experimental: {
    serverActions: { bodySizeLimit: "20mb" },
  },
};

export default nextConfig;
