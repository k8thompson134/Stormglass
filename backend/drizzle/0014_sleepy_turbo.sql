CREATE TABLE IF NOT EXISTS "air_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"location" text NOT NULL,
	"date" text NOT NULL,
	"peak_aqi" numeric(5, 2) NOT NULL,
	"peak_main_pollutant" text,
	"peak_cause" text,
	"hours_moderate_plus" integer NOT NULL,
	"kind_hours" jsonb NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "air_days_user_id_location_date_unique" UNIQUE("user_id","location","date")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "daily_symptom_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"source" text NOT NULL,
	"date" text NOT NULL,
	"worst_severity" integer,
	"crash" boolean NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "daily_symptom_summaries_user_id_source_date_unique" UNIQUE("user_id","source","date")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "air_days" ADD CONSTRAINT "air_days_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "daily_symptom_summaries" ADD CONSTRAINT "daily_symptom_summaries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
