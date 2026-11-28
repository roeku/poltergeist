CREATE TABLE "channel_format" (
	"channel_id" text NOT NULL,
	"format_id" text NOT NULL,
	CONSTRAINT "channel_format_channel_id_format_id_pk" PRIMARY KEY("channel_id","format_id")
);
--> statement-breakpoint
CREATE TABLE "format" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"aspect" text DEFAULT '9:16' NOT NULL,
	"min_length_s" integer DEFAULT 15 NOT NULL,
	"max_length_s" integer DEFAULT 60 NOT NULL,
	"captions" boolean DEFAULT true NOT NULL,
	"template" text,
	"builtin" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "channel_format" ADD CONSTRAINT "channel_format_channel_id_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channel"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_format" ADD CONSTRAINT "channel_format_format_id_format_id_fk" FOREIGN KEY ("format_id") REFERENCES "public"."format"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "format" ADD CONSTRAINT "format_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "format" ADD CONSTRAINT "format_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_format_workspace_slug" ON "format" USING btree ("workspace_id","slug");