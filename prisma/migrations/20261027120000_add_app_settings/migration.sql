-- Настройки приложения (ADR-0026): раздел = строка, значения = jsonb под Zod-схему.
-- Эта миграция создаётся вручную (в проекте `prisma migrate dev` не используется),
-- поэтому SQL пишется в стиле сгенерированных миграций и проверяется на стенде.

-- CreateTable
CREATE TABLE "public"."app_settings" (
    "scope" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" TEXT,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("scope")
);

-- CreateTable
CREATE TABLE "public"."settings_audit" (
    "id" BIGSERIAL NOT NULL,
    "scope" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB NOT NULL,
    "actor" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settings_audit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "settings_audit_scope_created_at_idx" ON "public"."settings_audit"("scope", "created_at");

-- Seed: состояние по умолчанию совпадает с фактическим поведением — подтверждение
-- номера обратным звонком включено, код по SMS выключен (реального SMS-провайдера
-- нет: `SMS_SENDER` = ConsoleSmsSender).
INSERT INTO "public"."app_settings" ("scope", "value")
VALUES ('phone', '{"sms": false, "call": true}'::jsonb)
ON CONFLICT ("scope") DO NOTHING;
