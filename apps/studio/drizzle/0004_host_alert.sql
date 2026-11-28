CREATE TABLE "host_alert" (
	"id" text PRIMARY KEY NOT NULL,
	"down" boolean DEFAULT false NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"down_since" timestamp with time zone,
	"last_alert_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
