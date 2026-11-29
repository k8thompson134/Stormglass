ALTER TABLE "air_quality_data" ADD COLUMN "main_pollutant" text;--> statement-breakpoint
ALTER TABLE "air_quality_data" ADD COLUMN "dust" numeric(7, 2);--> statement-breakpoint
ALTER TABLE "air_quality_data" ADD COLUMN "aqi_pm25" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "air_quality_data" ADD COLUMN "aqi_pm10" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "air_quality_data" ADD COLUMN "aqi_ozone" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "air_quality_data" ADD COLUMN "aqi_no2" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "air_quality_data" ADD COLUMN "aqi_so2" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "air_quality_data" ADD COLUMN "aqi_co" numeric(5, 2);