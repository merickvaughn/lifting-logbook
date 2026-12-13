-- The rest timer's settings follow the lifter between devices (#962). Additive and nullable:
-- null means never saved, and the browser keeps using its own copy.
ALTER TABLE "user_settings" ADD COLUMN "timerSettings" JSONB;
