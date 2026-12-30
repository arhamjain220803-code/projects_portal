-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Payment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL DEFAULT 'INVOICE',
    "invoiceId" TEXT,
    "poId" TEXT,
    "advanceId" TEXT,
    "amount" DECIMAL NOT NULL,
    "paymentDate" DATETIME NOT NULL,
    "referenceNumber" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "remarks" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Payment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "TaxInvoice" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Payment_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Payment_advanceId_fkey" FOREIGN KEY ("advanceId") REFERENCES "Payment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Payment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Payment" ("amount", "createdAt", "createdById", "id", "invoiceId", "mode", "paymentDate", "referenceNumber", "remarks") SELECT "amount", "createdAt", "createdById", "id", "invoiceId", "mode", "paymentDate", "referenceNumber", "remarks" FROM "Payment";
DROP TABLE "Payment";
ALTER TABLE "new_Payment" RENAME TO "Payment";
CREATE INDEX "Payment_invoiceId_idx" ON "Payment"("invoiceId");
CREATE INDEX "Payment_poId_idx" ON "Payment"("poId");
CREATE INDEX "Payment_advanceId_idx" ON "Payment"("advanceId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
