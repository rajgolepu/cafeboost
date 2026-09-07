export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      activity_logs: {
        Row: {
          cafe_id: string
          created_at: string
          id: string
          kind: string
          message: string
        }
        Insert: {
          cafe_id: string
          created_at?: string
          id?: string
          kind?: string
          message: string
        }
        Update: {
          cafe_id?: string
          created_at?: string
          id?: string
          kind?: string
          message?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_logs_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_logs_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_events: {
        Row: {
          amount_inr: number | null
          cafe_id: string | null
          created_at: string
          event_type: string
          id: string
          raw: Json
          razorpay_payment_id: string | null
          razorpay_subscription_id: string | null
          subscription_id: string | null
        }
        Insert: {
          amount_inr?: number | null
          cafe_id?: string | null
          created_at?: string
          event_type: string
          id?: string
          raw?: Json
          razorpay_payment_id?: string | null
          razorpay_subscription_id?: string | null
          subscription_id?: string | null
        }
        Update: {
          amount_inr?: number | null
          cafe_id?: string | null
          created_at?: string
          event_type?: string
          id?: string
          raw?: Json
          razorpay_payment_id?: string | null
          razorpay_subscription_id?: string | null
          subscription_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "billing_events_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_events_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_events_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "cafe_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          average_spend: number | null
          booking_date: string
          booking_time: string
          cafe_id: string
          cancellation_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_out_at: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          customer_name: string
          customer_phone: string | null
          customer_user_id: string | null
          estimated_wait_time_minutes: number | null
          id: string
          no_show_count: number
          notes: string | null
          occasion: string | null
          persons: number
          preferred_time: string | null
          requests: string[] | null
          special_requests: string | null
          status: Database["public"]["Enums"]["booking_status"]
          table_no: string | null
          total_visits: number
          updated_at: string
          waitlist_added_at: string | null
          waitlist_notes: string | null
          waitlist_position: number | null
          waitlist_promoted_at: string | null
          waitlist_status: Database["public"]["Enums"]["waitlist_status"] | null
        }
        Insert: {
          average_spend?: number | null
          booking_date: string
          booking_time: string
          cafe_id: string
          cancellation_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          checked_in_at?: string | null
          checked_out_at?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          customer_name: string
          customer_phone?: string | null
          customer_user_id?: string | null
          estimated_wait_time_minutes?: number | null
          id?: string
          no_show_count?: number
          notes?: string | null
          occasion?: string | null
          persons?: number
          preferred_time?: string | null
          requests?: string[] | null
          special_requests?: string | null
          status?: Database["public"]["Enums"]["booking_status"]
          table_no?: string | null
          total_visits?: number
          updated_at?: string
          waitlist_added_at?: string | null
          waitlist_notes?: string | null
          waitlist_position?: number | null
          waitlist_promoted_at?: string | null
          waitlist_status?:
            | Database["public"]["Enums"]["waitlist_status"]
            | null
        }
        Update: {
          average_spend?: number | null
          booking_date?: string
          booking_time?: string
          cafe_id?: string
          cancellation_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          checked_in_at?: string | null
          checked_out_at?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          customer_name?: string
          customer_phone?: string | null
          customer_user_id?: string | null
          estimated_wait_time_minutes?: number | null
          id?: string
          no_show_count?: number
          notes?: string | null
          occasion?: string | null
          persons?: number
          preferred_time?: string | null
          requests?: string[] | null
          special_requests?: string | null
          status?: Database["public"]["Enums"]["booking_status"]
          table_no?: string | null
          total_visits?: number
          updated_at?: string
          waitlist_added_at?: string | null
          waitlist_notes?: string | null
          waitlist_position?: number | null
          waitlist_promoted_at?: string | null
          waitlist_status?:
            | Database["public"]["Enums"]["waitlist_status"]
            | null
        }
        Relationships: [
          {
            foreignKeyName: "bookings_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      cafe_invoice_sequences: {
        Row: {
          cafe_id: string
          fy: string
          last_seq: number
        }
        Insert: {
          cafe_id: string
          fy: string
          last_seq?: number
        }
        Update: {
          cafe_id?: string
          fy?: string
          last_seq?: number
        }
        Relationships: [
          {
            foreignKeyName: "cafe_invoice_sequences_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cafe_invoice_sequences_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      cafe_staff: {
        Row: {
          cafe_id: string
          created_at: string
          email: string | null
          full_name: string | null
          id: string
          joined_at: string
          on_break: boolean
          role: Database["public"]["Enums"]["app_role"]
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          cafe_id: string
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
          joined_at?: string
          on_break?: boolean
          role: Database["public"]["Enums"]["app_role"]
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          cafe_id?: string
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
          joined_at?: string
          on_break?: boolean
          role?: Database["public"]["Enums"]["app_role"]
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fk_cafe_staff_cafe"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fk_cafe_staff_cafe"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      cafe_staff_codes: {
        Row: {
          active: boolean
          cafe_id: string
          code: string
          created_at: string
          created_by: string
          expires_at: string | null
          id: string
          invited_email: string | null
          max_uses: number | null
          role: Database["public"]["Enums"]["app_role"]
          token: string
          updated_at: string
          used_count: number
        }
        Insert: {
          active?: boolean
          cafe_id: string
          code: string
          created_at?: string
          created_by: string
          expires_at?: string | null
          id?: string
          invited_email?: string | null
          max_uses?: number | null
          role: Database["public"]["Enums"]["app_role"]
          token: string
          updated_at?: string
          used_count?: number
        }
        Update: {
          active?: boolean
          cafe_id?: string
          code?: string
          created_at?: string
          created_by?: string
          expires_at?: string | null
          id?: string
          invited_email?: string | null
          max_uses?: number | null
          role?: Database["public"]["Enums"]["app_role"]
          token?: string
          updated_at?: string
          used_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "fk_cafe_staff_codes_cafe"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fk_cafe_staff_codes_cafe"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      cafe_subscriptions: {
        Row: {
          cafe_id: string
          cancel_at_period_end: boolean
          cancelled_at: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          notes: string | null
          past_due_since: string | null
          paused_at: string | null
          paused_reason: string | null
          plan_id: string | null
          razorpay_customer_id: string | null
          razorpay_subscription_id: string | null
          status: Database["public"]["Enums"]["subscription_status"]
          subscribed_price_monthly_inr: number | null
          trial_ends_at: string | null
          trial_started_at: string | null
          updated_at: string
        }
        Insert: {
          cafe_id: string
          cancel_at_period_end?: boolean
          cancelled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          notes?: string | null
          past_due_since?: string | null
          paused_at?: string | null
          paused_reason?: string | null
          plan_id?: string | null
          razorpay_customer_id?: string | null
          razorpay_subscription_id?: string | null
          status?: Database["public"]["Enums"]["subscription_status"]
          subscribed_price_monthly_inr?: number | null
          trial_ends_at?: string | null
          trial_started_at?: string | null
          updated_at?: string
        }
        Update: {
          cafe_id?: string
          cancel_at_period_end?: boolean
          cancelled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          notes?: string | null
          past_due_since?: string | null
          paused_at?: string | null
          paused_reason?: string | null
          plan_id?: string | null
          razorpay_customer_id?: string | null
          razorpay_subscription_id?: string | null
          status?: Database["public"]["Enums"]["subscription_status"]
          subscribed_price_monthly_inr?: number | null
          trial_ends_at?: string | null
          trial_started_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cafe_subscriptions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: true
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cafe_subscriptions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: true
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cafe_subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      cafes: {
        Row: {
          accept_online_orders: boolean
          accept_reservations: boolean
          address: string | null
          analytics_enabled: boolean
          auto_response_feedback: boolean
          avg_visit_minutes: number
          banner_url: string | null
          booking_duration_minutes: number
          cash_drawer_enabled: boolean
          city: string | null
          country: string | null
          created_at: string
          currency: string
          data_retention_days: number
          description: string | null
          email: string | null
          eta_presets: number[]
          export_enabled: boolean
          feedback_enabled: boolean
          feedback_thank_you_message: string
          gstin: string | null
          id: string
          kds_enabled: boolean
          kds_pairing_code: string | null
          kds_pairing_code_set_at: string | null
          kds_pin_hash: string | null
          logo_url: string | null
          loyalty_enabled: boolean
          name: string
          no_show_fee_inr: number
          no_show_grace_count: number
          onboarding_completed: boolean
          opening_hours: Json
          operational_alerts_enabled: boolean
          order_modification_window_minutes: number
          order_timer_enabled: boolean
          owner_user_id: string | null
          phone: string | null
          points_per_currency: number
          quiet_hours: Json | null
          razorpay_key_id: string | null
          razorpay_key_secret: string | null
          razorpay_mode: string
          realtime_metrics_enabled: boolean
          referral_reward_points: number
          seating_capacity: number
          slot_capacity: number
          slug: string
          sound_alerts_enabled: boolean
          split_bill_enabled: boolean
          staff_metrics_enabled: boolean
          staff_runner_enabled: boolean
          state: string | null
          stuck_kitchen_minutes: number
          stuck_ready_minutes: number
          stuck_unaccepted_minutes: number
          table_management_enabled: boolean
          table_ordering_enabled: boolean
          table_qr_codes_enabled: boolean
          tax_rate: number
          timezone: string
          updated_at: string
        }
        Insert: {
          accept_online_orders?: boolean
          accept_reservations?: boolean
          address?: string | null
          analytics_enabled?: boolean
          auto_response_feedback?: boolean
          avg_visit_minutes?: number
          banner_url?: string | null
          booking_duration_minutes?: number
          cash_drawer_enabled?: boolean
          city?: string | null
          country?: string | null
          created_at?: string
          currency?: string
          data_retention_days?: number
          description?: string | null
          email?: string | null
          eta_presets?: number[]
          export_enabled?: boolean
          feedback_enabled?: boolean
          feedback_thank_you_message?: string
          gstin?: string | null
          id?: string
          kds_enabled?: boolean
          kds_pairing_code?: string | null
          kds_pairing_code_set_at?: string | null
          kds_pin_hash?: string | null
          logo_url?: string | null
          loyalty_enabled?: boolean
          name: string
          no_show_fee_inr?: number
          no_show_grace_count?: number
          onboarding_completed?: boolean
          opening_hours?: Json
          operational_alerts_enabled?: boolean
          order_modification_window_minutes?: number
          order_timer_enabled?: boolean
          owner_user_id?: string | null
          phone?: string | null
          points_per_currency?: number
          quiet_hours?: Json | null
          razorpay_key_id?: string | null
          razorpay_key_secret?: string | null
          razorpay_mode?: string
          realtime_metrics_enabled?: boolean
          referral_reward_points?: number
          seating_capacity?: number
          slot_capacity?: number
          slug: string
          sound_alerts_enabled?: boolean
          split_bill_enabled?: boolean
          staff_metrics_enabled?: boolean
          staff_runner_enabled?: boolean
          state?: string | null
          stuck_kitchen_minutes?: number
          stuck_ready_minutes?: number
          stuck_unaccepted_minutes?: number
          table_management_enabled?: boolean
          table_ordering_enabled?: boolean
          table_qr_codes_enabled?: boolean
          tax_rate?: number
          timezone?: string
          updated_at?: string
        }
        Update: {
          accept_online_orders?: boolean
          accept_reservations?: boolean
          address?: string | null
          analytics_enabled?: boolean
          auto_response_feedback?: boolean
          avg_visit_minutes?: number
          banner_url?: string | null
          booking_duration_minutes?: number
          cash_drawer_enabled?: boolean
          city?: string | null
          country?: string | null
          created_at?: string
          currency?: string
          data_retention_days?: number
          description?: string | null
          email?: string | null
          eta_presets?: number[]
          export_enabled?: boolean
          feedback_enabled?: boolean
          feedback_thank_you_message?: string
          gstin?: string | null
          id?: string
          kds_enabled?: boolean
          kds_pairing_code?: string | null
          kds_pairing_code_set_at?: string | null
          kds_pin_hash?: string | null
          logo_url?: string | null
          loyalty_enabled?: boolean
          name?: string
          no_show_fee_inr?: number
          no_show_grace_count?: number
          onboarding_completed?: boolean
          opening_hours?: Json
          operational_alerts_enabled?: boolean
          order_modification_window_minutes?: number
          order_timer_enabled?: boolean
          owner_user_id?: string | null
          phone?: string | null
          points_per_currency?: number
          quiet_hours?: Json | null
          razorpay_key_id?: string | null
          razorpay_key_secret?: string | null
          razorpay_mode?: string
          realtime_metrics_enabled?: boolean
          referral_reward_points?: number
          seating_capacity?: number
          slot_capacity?: number
          slug?: string
          sound_alerts_enabled?: boolean
          split_bill_enabled?: boolean
          staff_metrics_enabled?: boolean
          staff_runner_enabled?: boolean
          state?: string | null
          stuck_kitchen_minutes?: number
          stuck_ready_minutes?: number
          stuck_unaccepted_minutes?: number
          table_management_enabled?: boolean
          table_ordering_enabled?: boolean
          table_qr_codes_enabled?: boolean
          tax_rate?: number
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      cash_collections: {
        Row: {
          amount: number
          cafe_id: string
          collected_at: string
          id: string
          order_id: string
          staff_id: string
        }
        Insert: {
          amount: number
          cafe_id: string
          collected_at?: string
          id?: string
          order_id: string
          staff_id: string
        }
        Update: {
          amount?: number
          cafe_id?: string
          collected_at?: string
          id?: string
          order_id?: string
          staff_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_collections_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_collections_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_collections_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_drawer_transactions: {
        Row: {
          amount: number
          cafe_id: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          new_balance: number
          notes: string | null
          previous_balance: number
          reference_booking_id: string | null
          reference_order_id: string | null
          staff_user_id: string | null
          transaction_type: string
        }
        Insert: {
          amount: number
          cafe_id: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          new_balance?: number
          notes?: string | null
          previous_balance?: number
          reference_booking_id?: string | null
          reference_order_id?: string | null
          staff_user_id?: string | null
          transaction_type: string
        }
        Update: {
          amount?: number
          cafe_id?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          new_balance?: number
          notes?: string | null
          previous_balance?: number
          reference_booking_id?: string | null
          reference_order_id?: string | null
          staff_user_id?: string | null
          transaction_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_drawer_transactions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_drawer_transactions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_drawer_transactions_reference_booking_id_fkey"
            columns: ["reference_booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_drawer_transactions_reference_order_id_fkey"
            columns: ["reference_order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_favorites: {
        Row: {
          added_at: string
          cafe_id: string
          customer_id: string
          id: string
          menu_item_id: string
          notes: string | null
        }
        Insert: {
          added_at?: string
          cafe_id: string
          customer_id: string
          id?: string
          menu_item_id: string
          notes?: string | null
        }
        Update: {
          added_at?: string
          cafe_id?: string
          customer_id?: string
          id?: string
          menu_item_id?: string
          notes?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customer_favorites_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_favorites_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_favorites_menu_item_id_fkey"
            columns: ["menu_item_id"]
            isOneToOne: false
            referencedRelation: "menu_items"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_feedback: {
        Row: {
          anonymous: boolean
          booking_id: string | null
          cafe_id: string
          category: string
          comments: string | null
          created_at: string
          customer_id: string
          id: string
          order_id: string | null
          rating: number
          responded: boolean
          responded_at: string | null
          responded_by: string | null
          response: string | null
          updated_at: string
        }
        Insert: {
          anonymous?: boolean
          booking_id?: string | null
          cafe_id: string
          category?: string
          comments?: string | null
          created_at?: string
          customer_id: string
          id?: string
          order_id?: string | null
          rating: number
          responded?: boolean
          responded_at?: string | null
          responded_by?: string | null
          response?: string | null
          updated_at?: string
        }
        Update: {
          anonymous?: boolean
          booking_id?: string | null
          cafe_id?: string
          category?: string
          comments?: string | null
          created_at?: string
          customer_id?: string
          id?: string
          order_id?: string | null
          rating?: number
          responded?: boolean
          responded_at?: string | null
          responded_by?: string | null
          response?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_feedback_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_feedback_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_feedback_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_visits: {
        Row: {
          cafe_id: string
          counted_at: string
          customer_id: string
          id: string
          login_session_id: string
        }
        Insert: {
          cafe_id: string
          counted_at?: string
          customer_id: string
          id?: string
          login_session_id: string
        }
        Update: {
          cafe_id?: string
          counted_at?: string
          customer_id?: string
          id?: string
          login_session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_visits_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_visits_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      kds_devices: {
        Row: {
          active: boolean
          cafe_id: string
          created_at: string
          device_token: string
          expires_at: string | null
          id: string
          label: string | null
          last_seen_at: string | null
          paired_at: string
        }
        Insert: {
          active?: boolean
          cafe_id: string
          created_at?: string
          device_token: string
          expires_at?: string | null
          id?: string
          label?: string | null
          last_seen_at?: string | null
          paired_at?: string
        }
        Update: {
          active?: boolean
          cafe_id?: string
          created_at?: string
          device_token?: string
          expires_at?: string | null
          id?: string
          label?: string | null
          last_seen_at?: string | null
          paired_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kds_devices_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kds_devices_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      kds_pairing_attempts: {
        Row: {
          attempted_at: string
          cafe_id: string | null
          id: string
          identifier: string
          success: boolean
          updated_at: string
        }
        Insert: {
          attempted_at?: string
          cafe_id?: string | null
          id?: string
          identifier: string
          success?: boolean
          updated_at?: string
        }
        Update: {
          attempted_at?: string
          cafe_id?: string | null
          id?: string
          identifier?: string
          success?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kds_pairing_attempts_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kds_pairing_attempts_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      loyalty_memberships: {
        Row: {
          cafe_id: string
          created_at: string
          customer_user_id: string
          id: string
          last_visit_at: string | null
          loyalty_points: number
          total_visits: number
          updated_at: string
        }
        Insert: {
          cafe_id: string
          created_at?: string
          customer_user_id: string
          id?: string
          last_visit_at?: string | null
          loyalty_points?: number
          total_visits?: number
          updated_at?: string
        }
        Update: {
          cafe_id?: string
          created_at?: string
          customer_user_id?: string
          id?: string
          last_visit_at?: string | null
          loyalty_points?: number
          total_visits?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "loyalty_memberships_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loyalty_memberships_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      loyalty_rewards: {
        Row: {
          active: boolean
          cafe_id: string
          created_at: string
          description: string | null
          id: string
          kind: Database["public"]["Enums"]["reward_kind"]
          metadata: Json
          required_points: number
          title: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          cafe_id: string
          created_at?: string
          description?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["reward_kind"]
          metadata?: Json
          required_points?: number
          title: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          cafe_id?: string
          created_at?: string
          description?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["reward_kind"]
          metadata?: Json
          required_points?: number
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "loyalty_rewards_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loyalty_rewards_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      loyalty_transactions: {
        Row: {
          cafe_id: string
          created_at: string
          customer_user_id: string
          id: string
          note: string | null
          points: number
          related_order_id: string | null
          type: Database["public"]["Enums"]["loyalty_txn_type"]
        }
        Insert: {
          cafe_id: string
          created_at?: string
          customer_user_id: string
          id?: string
          note?: string | null
          points: number
          related_order_id?: string | null
          type?: Database["public"]["Enums"]["loyalty_txn_type"]
        }
        Update: {
          cafe_id?: string
          created_at?: string
          customer_user_id?: string
          id?: string
          note?: string | null
          points?: number
          related_order_id?: string | null
          type?: Database["public"]["Enums"]["loyalty_txn_type"]
        }
        Relationships: [
          {
            foreignKeyName: "loyalty_transactions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loyalty_transactions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      menu_items: {
        Row: {
          available: boolean
          cafe_id: string
          category: string
          created_at: string
          description: string | null
          emoji: string | null
          id: string
          image_url: string | null
          name: string
          price: number
          tags: string[]
          updated_at: string
        }
        Insert: {
          available?: boolean
          cafe_id: string
          category: string
          created_at?: string
          description?: string | null
          emoji?: string | null
          id?: string
          image_url?: string | null
          name: string
          price?: number
          tags?: string[]
          updated_at?: string
        }
        Update: {
          available?: boolean
          cafe_id?: string
          category?: string
          created_at?: string
          description?: string | null
          emoji?: string | null
          id?: string
          image_url?: string | null
          name?: string
          price?: number
          tags?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "menu_items_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "menu_items_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          cafe_id: string
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["notification_kind"]
          owner_user_id: string
          read: boolean
          related_id: string | null
          title: string
        }
        Insert: {
          body?: string | null
          cafe_id: string
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["notification_kind"]
          owner_user_id: string
          read?: boolean
          related_id?: string | null
          title: string
        }
        Update: {
          body?: string | null
          cafe_id?: string
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["notification_kind"]
          owner_user_id?: string
          read?: boolean
          related_id?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          id: string
          menu_item_id: string | null
          name: string
          order_id: string
          price: number
          quantity: number
        }
        Insert: {
          id?: string
          menu_item_id?: string | null
          name: string
          order_id: string
          price?: number
          quantity?: number
        }
        Update: {
          id?: string
          menu_item_id?: string | null
          name?: string
          order_id?: string
          price?: number
          quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_menu_item_id_fkey"
            columns: ["menu_item_id"]
            isOneToOne: false
            referencedRelation: "menu_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          assigned_staff_id: string | null
          cafe_id: string
          cancellation_requested: boolean
          completed_at: string | null
          completed_by: string | null
          created_at: string
          customer_name: string
          customer_phone: string | null
          customer_user_id: string | null
          discount_amount: number
          earned_points: number
          eta_set_by: string | null
          eta_updated_at: string | null
          id: string
          invoice_number: string | null
          login_session_id: string | null
          modification_reason: string | null
          modified_at: string | null
          modified_by: string | null
          notes: string | null
          original_order_id: string | null
          paid_at: string | null
          paid_collected_by: string | null
          payment_method: string | null
          payment_status: Database["public"]["Enums"]["payment_status"]
          prepared_by: string | null
          preparing_at: string | null
          priority: Database["public"]["Enums"]["order_priority"]
          razorpay_order_id: string | null
          razorpay_payment_id: string | null
          razorpay_signature: string | null
          ready_at: string | null
          ready_by: string | null
          refund_id: string | null
          refund_rejection_reason: string | null
          refund_requested: boolean
          refund_workflow_status: Database["public"]["Enums"]["refund_status"]
          refunded_amount: number
          refunded_at: string | null
          refunded_by: string | null
          served_at: string | null
          served_by: string | null
          source: Database["public"]["Enums"]["order_source"]
          split_parent_id: string | null
          split_sequence: number
          split_total_count: number
          status: Database["public"]["Enums"]["order_status"]
          subtotal: number
          table_no: string | null
          tax_amount: number
          timer_alert_sent: boolean
          timer_expected_seconds: number | null
          timer_paused_at: string | null
          timer_started_at: string | null
          timer_total_seconds: number
          total_amount: number
          updated_at: string
          wait_eta_minutes: number | null
        }
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          assigned_staff_id?: string | null
          cafe_id: string
          cancellation_requested?: boolean
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string
          customer_name: string
          customer_phone?: string | null
          customer_user_id?: string | null
          discount_amount?: number
          earned_points?: number
          eta_set_by?: string | null
          eta_updated_at?: string | null
          id?: string
          invoice_number?: string | null
          login_session_id?: string | null
          modification_reason?: string | null
          modified_at?: string | null
          modified_by?: string | null
          notes?: string | null
          original_order_id?: string | null
          paid_at?: string | null
          paid_collected_by?: string | null
          payment_method?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"]
          prepared_by?: string | null
          preparing_at?: string | null
          priority?: Database["public"]["Enums"]["order_priority"]
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          razorpay_signature?: string | null
          ready_at?: string | null
          ready_by?: string | null
          refund_id?: string | null
          refund_rejection_reason?: string | null
          refund_requested?: boolean
          refund_workflow_status?: Database["public"]["Enums"]["refund_status"]
          refunded_amount?: number
          refunded_at?: string | null
          refunded_by?: string | null
          served_at?: string | null
          served_by?: string | null
          source?: Database["public"]["Enums"]["order_source"]
          split_parent_id?: string | null
          split_sequence?: number
          split_total_count?: number
          status?: Database["public"]["Enums"]["order_status"]
          subtotal?: number
          table_no?: string | null
          tax_amount?: number
          timer_alert_sent?: boolean
          timer_expected_seconds?: number | null
          timer_paused_at?: string | null
          timer_started_at?: string | null
          timer_total_seconds?: number
          total_amount?: number
          updated_at?: string
          wait_eta_minutes?: number | null
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          assigned_staff_id?: string | null
          cafe_id?: string
          cancellation_requested?: boolean
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string
          customer_name?: string
          customer_phone?: string | null
          customer_user_id?: string | null
          discount_amount?: number
          earned_points?: number
          eta_set_by?: string | null
          eta_updated_at?: string | null
          id?: string
          invoice_number?: string | null
          login_session_id?: string | null
          modification_reason?: string | null
          modified_at?: string | null
          modified_by?: string | null
          notes?: string | null
          original_order_id?: string | null
          paid_at?: string | null
          paid_collected_by?: string | null
          payment_method?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"]
          prepared_by?: string | null
          preparing_at?: string | null
          priority?: Database["public"]["Enums"]["order_priority"]
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          razorpay_signature?: string | null
          ready_at?: string | null
          ready_by?: string | null
          refund_id?: string | null
          refund_rejection_reason?: string | null
          refund_requested?: boolean
          refund_workflow_status?: Database["public"]["Enums"]["refund_status"]
          refunded_amount?: number
          refunded_at?: string | null
          refunded_by?: string | null
          served_at?: string | null
          served_by?: string | null
          source?: Database["public"]["Enums"]["order_source"]
          split_parent_id?: string | null
          split_sequence?: number
          split_total_count?: number
          status?: Database["public"]["Enums"]["order_status"]
          subtotal?: number
          table_no?: string | null
          tax_amount?: number
          timer_alert_sent?: boolean
          timer_expected_seconds?: number | null
          timer_paused_at?: string | null
          timer_started_at?: string | null
          timer_total_seconds?: number
          total_amount?: number
          updated_at?: string
          wait_eta_minutes?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_original_order_id_fkey"
            columns: ["original_order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_split_parent_id_fkey"
            columns: ["split_parent_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      otp_requests: {
        Row: {
          attempts: number
          code_hash: string
          consumed_at: string | null
          created_at: string
          expires_at: string
          id: string
          phone: string
          salt: string
        }
        Insert: {
          attempts?: number
          code_hash: string
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          id?: string
          phone: string
          salt: string
        }
        Update: {
          attempts?: number
          code_hash?: string
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          phone?: string
          salt?: string
        }
        Relationships: []
      }
      otp_send_log: {
        Row: {
          created_at: string
          id: number
          identifier: string | null
          phone: string
          success: boolean
        }
        Insert: {
          created_at?: string
          id?: never
          identifier?: string | null
          phone: string
          success?: boolean
        }
        Update: {
          created_at?: string
          id?: never
          identifier?: string | null
          phone?: string
          success?: boolean
        }
        Relationships: []
      }
      payment_attempts: {
        Row: {
          amount: number | null
          cafe_id: string
          created_at: string
          event: string
          id: string
          method: string | null
          order_id: string
          raw: Json | null
          razorpay_order_id: string | null
          razorpay_payment_id: string | null
          status: string
        }
        Insert: {
          amount?: number | null
          cafe_id: string
          created_at?: string
          event: string
          id?: string
          method?: string | null
          order_id: string
          raw?: Json | null
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          status: string
        }
        Update: {
          amount?: number | null
          cafe_id?: string
          created_at?: string
          event?: string
          id?: string
          method?: string | null
          order_id?: string
          raw?: Json | null
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_attempts_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_attempts_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_attempts_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_settings: {
        Row: {
          description: string | null
          key: string
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          description?: string | null
          key: string
          updated_at?: string
          updated_by?: string | null
          value: Json
        }
        Update: {
          description?: string | null
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: []
      }
      privacy_requests: {
        Row: {
          created_at: string
          details: string | null
          handled_at: string | null
          id: string
          request_type: string
          status: string
          user_id: string
        }
        Insert: {
          created_at?: string
          details?: string | null
          handled_at?: string | null
          id?: string
          request_type: string
          status?: string
          user_id: string
        }
        Update: {
          created_at?: string
          details?: string | null
          handled_at?: string | null
          id?: string
          request_type?: string
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          birthday: string | null
          cafe_id: string | null
          claimed_at: string | null
          created_at: string
          email: string | null
          favorite_cafes: string[]
          full_name: string | null
          id: string
          is_guest: boolean
          notes: string | null
          phone: string | null
          recent_cafes: Json
          referral_code: string | null
          referral_count: number
          referred_by: string | null
          role: Database["public"]["Enums"]["app_role"]
          tags: string[]
          total_referral_rewards: number
          updated_at: string
          user_id: string
        }
        Insert: {
          birthday?: string | null
          cafe_id?: string | null
          claimed_at?: string | null
          created_at?: string
          email?: string | null
          favorite_cafes?: string[]
          full_name?: string | null
          id?: string
          is_guest?: boolean
          notes?: string | null
          phone?: string | null
          recent_cafes?: Json
          referral_code?: string | null
          referral_count?: number
          referred_by?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          tags?: string[]
          total_referral_rewards?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          birthday?: string | null
          cafe_id?: string | null
          claimed_at?: string | null
          created_at?: string
          email?: string | null
          favorite_cafes?: string[]
          full_name?: string | null
          id?: string
          is_guest?: boolean
          notes?: string | null
          phone?: string | null
          recent_cafes?: Json
          referral_code?: string | null
          referral_count?: number
          referred_by?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          tags?: string[]
          total_referral_rewards?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_referred_by_fkey"
            columns: ["referred_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          cafe_id: string | null
          created_at: string
          endpoint: string
          id: string
          last_used_at: string | null
          p256dh: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          auth: string
          cafe_id?: string | null
          created_at?: string
          endpoint: string
          id?: string
          last_used_at?: string | null
          p256dh: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth?: string
          cafe_id?: string | null
          created_at?: string
          endpoint?: string
          id?: string
          last_used_at?: string | null
          p256dh?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_subscriptions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      referrals: {
        Row: {
          cafe_id: string | null
          completed_at: string | null
          created_at: string
          id: string
          referred_id: string
          referrer_id: string
          reward_awarded_at: string | null
          reward_points: number
          status: string
        }
        Insert: {
          cafe_id?: string | null
          completed_at?: string | null
          created_at?: string
          id?: string
          referred_id: string
          referrer_id: string
          reward_awarded_at?: string | null
          reward_points?: number
          status?: string
        }
        Update: {
          cafe_id?: string | null
          completed_at?: string | null
          created_at?: string
          id?: string
          referred_id?: string
          referrer_id?: string
          reward_awarded_at?: string | null
          reward_points?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "referrals_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referrals_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referrals_referred_id_fkey"
            columns: ["referred_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referrals_referrer_id_fkey"
            columns: ["referrer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      reward_redemptions: {
        Row: {
          cafe_id: string
          code: string
          created_at: string
          customer_user_id: string
          id: string
          points_spent: number
          redeemed_at: string | null
          reward_id: string
          reward_title: string
          status: Database["public"]["Enums"]["redemption_status"]
        }
        Insert: {
          cafe_id: string
          code: string
          created_at?: string
          customer_user_id: string
          id?: string
          points_spent: number
          redeemed_at?: string | null
          reward_id: string
          reward_title: string
          status?: Database["public"]["Enums"]["redemption_status"]
        }
        Update: {
          cafe_id?: string
          code?: string
          created_at?: string
          customer_user_id?: string
          id?: string
          points_spent?: number
          redeemed_at?: string | null
          reward_id?: string
          reward_title?: string
          status?: Database["public"]["Enums"]["redemption_status"]
        }
        Relationships: [
          {
            foreignKeyName: "reward_redemptions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reward_redemptions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reward_redemptions_reward_id_fkey"
            columns: ["reward_id"]
            isOneToOne: false
            referencedRelation: "loyalty_rewards"
            referencedColumns: ["id"]
          },
        ]
      }
      security_audit_log: {
        Row: {
          cafe_id: string | null
          created_at: string
          details: Json | null
          event_type: string
          id: string
          ip_address: unknown
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          cafe_id?: string | null
          created_at?: string
          details?: Json | null
          event_type: string
          id?: string
          ip_address?: unknown
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          cafe_id?: string | null
          created_at?: string
          details?: Json | null
          event_type?: string
          id?: string
          ip_address?: unknown
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "security_audit_log_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "security_audit_log_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      split_bills: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          original_order_id: string
          split_details: Json
          split_order_id: string
          split_type: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          original_order_id: string
          split_details?: Json
          split_order_id: string
          split_type: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          original_order_id?: string
          split_details?: Json
          split_order_id?: string
          split_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "split_bills_original_order_id_fkey"
            columns: ["original_order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "split_bills_split_order_id_fkey"
            columns: ["split_order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_breaks: {
        Row: {
          cafe_id: string
          created_at: string
          ended_at: string | null
          id: string
          shift_id: string
          started_at: string
          user_id: string
        }
        Insert: {
          cafe_id: string
          created_at?: string
          ended_at?: string | null
          id?: string
          shift_id: string
          started_at?: string
          user_id: string
        }
        Update: {
          cafe_id?: string
          created_at?: string
          ended_at?: string | null
          id?: string
          shift_id?: string
          started_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_breaks_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_breaks_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_breaks_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "staff_shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_performance_snapshots: {
        Row: {
          cafe_id: string
          created_at: string
          id: string
          metrics: Json
          snapshot_date: string
          staff_id: string
        }
        Insert: {
          cafe_id: string
          created_at?: string
          id?: string
          metrics?: Json
          snapshot_date: string
          staff_id: string
        }
        Update: {
          cafe_id?: string
          created_at?: string
          id?: string
          metrics?: Json
          snapshot_date?: string
          staff_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_performance_snapshots_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_performance_snapshots_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_performance_snapshots_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_shifts: {
        Row: {
          cafe_id: string
          clock_in_at: string
          clock_out_at: string | null
          created_at: string
          id: string
          notes: string | null
          total_break_seconds: number
          user_id: string
        }
        Insert: {
          cafe_id: string
          clock_in_at?: string
          clock_out_at?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          total_break_seconds?: number
          user_id: string
        }
        Update: {
          cafe_id?: string
          clock_in_at?: string
          clock_out_at?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          total_break_seconds?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_shifts_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_shifts_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_plans: {
        Row: {
          code: string
          created_at: string
          description: string | null
          display_order: number
          features: Json
          id: string
          is_active: boolean
          max_customers: number | null
          max_locations: number
          name: string
          price_monthly_inr: number
          price_yearly_inr: number | null
          razorpay_plan_id: string | null
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          description?: string | null
          display_order?: number
          features?: Json
          id?: string
          is_active?: boolean
          max_customers?: number | null
          max_locations?: number
          name: string
          price_monthly_inr: number
          price_yearly_inr?: number | null
          razorpay_plan_id?: string | null
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          description?: string | null
          display_order?: number
          features?: Json
          id?: string
          is_active?: boolean
          max_customers?: number | null
          max_locations?: number
          name?: string
          price_monthly_inr?: number
          price_yearly_inr?: number | null
          razorpay_plan_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      table_session_members: {
        Row: {
          joined_at: string
          role: string
          session_id: string
          user_id: string
        }
        Insert: {
          joined_at?: string
          role?: string
          session_id: string
          user_id: string
        }
        Update: {
          joined_at?: string
          role?: string
          session_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "table_session_members_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "table_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      table_sessions: {
        Row: {
          cafe_id: string
          closed_at: string | null
          closed_by: string | null
          closed_reason: string | null
          created_at: string
          id: string
          join_code: string | null
          last_order_at: string | null
          opened_at: string
          opened_by: string | null
          order_count: number
          state: string
          table_id: string
          table_no: string
        }
        Insert: {
          cafe_id: string
          closed_at?: string | null
          closed_by?: string | null
          closed_reason?: string | null
          created_at?: string
          id?: string
          join_code?: string | null
          last_order_at?: string | null
          opened_at?: string
          opened_by?: string | null
          order_count?: number
          state?: string
          table_id: string
          table_no: string
        }
        Update: {
          cafe_id?: string
          closed_at?: string | null
          closed_by?: string | null
          closed_reason?: string | null
          created_at?: string
          id?: string
          join_code?: string | null
          last_order_at?: string | null
          opened_at?: string
          opened_by?: string | null
          order_count?: number
          state?: string
          table_id?: string
          table_no?: string
        }
        Relationships: [
          {
            foreignKeyName: "table_sessions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "table_sessions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "table_sessions_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
        ]
      }
      tables: {
        Row: {
          cafe_id: string
          capacity: number
          created_at: string
          current_booking_id: string | null
          current_order_id: string | null
          id: string
          location_description: string | null
          notes: string | null
          qr_code_generated_at: string | null
          qr_code_url: string | null
          status: Database["public"]["Enums"]["table_status"]
          table_name: string | null
          table_number: string
          table_tags: string[] | null
          updated_at: string
        }
        Insert: {
          cafe_id: string
          capacity?: number
          created_at?: string
          current_booking_id?: string | null
          current_order_id?: string | null
          id?: string
          location_description?: string | null
          notes?: string | null
          qr_code_generated_at?: string | null
          qr_code_url?: string | null
          status?: Database["public"]["Enums"]["table_status"]
          table_name?: string | null
          table_number: string
          table_tags?: string[] | null
          updated_at?: string
        }
        Update: {
          cafe_id?: string
          capacity?: number
          created_at?: string
          current_booking_id?: string | null
          current_order_id?: string | null
          id?: string
          location_description?: string | null
          notes?: string | null
          qr_code_generated_at?: string | null
          qr_code_url?: string | null
          status?: Database["public"]["Enums"]["table_status"]
          table_name?: string | null
          table_number?: string
          table_tags?: string[] | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tables_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tables_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tables_current_booking_id_fkey"
            columns: ["current_booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tables_current_order_id_fkey"
            columns: ["current_order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      cafes_safe: {
        Row: {
          accept_online_orders: boolean | null
          accept_reservations: boolean | null
          address: string | null
          analytics_enabled: boolean | null
          auto_response_feedback: boolean | null
          banner_url: string | null
          cash_drawer_enabled: boolean | null
          city: string | null
          country: string | null
          created_at: string | null
          currency: string | null
          data_retention_days: number | null
          description: string | null
          email: string | null
          eta_presets: number[] | null
          export_enabled: boolean | null
          feedback_enabled: boolean | null
          feedback_thank_you_message: string | null
          gstin: string | null
          id: string | null
          kds_enabled: boolean | null
          kds_pairing_code_set_at: string | null
          logo_url: string | null
          loyalty_enabled: boolean | null
          name: string | null
          onboarding_completed: boolean | null
          opening_hours: Json | null
          operational_alerts_enabled: boolean | null
          order_modification_window_minutes: number | null
          order_timer_enabled: boolean | null
          phone: string | null
          points_per_currency: number | null
          razorpay_key_id: string | null
          razorpay_mode: string | null
          realtime_metrics_enabled: boolean | null
          referral_reward_points: number | null
          seating_capacity: number | null
          slot_capacity: number | null
          slug: string | null
          sound_alerts_enabled: boolean | null
          split_bill_enabled: boolean | null
          staff_metrics_enabled: boolean | null
          staff_runner_enabled: boolean | null
          state: string | null
          stuck_kitchen_minutes: number | null
          stuck_ready_minutes: number | null
          stuck_unaccepted_minutes: number | null
          table_management_enabled: boolean | null
          table_ordering_enabled: boolean | null
          table_qr_codes_enabled: boolean | null
          tax_rate: number | null
          timezone: string | null
          updated_at: string | null
        }
        Insert: {
          accept_online_orders?: boolean | null
          accept_reservations?: boolean | null
          address?: string | null
          analytics_enabled?: boolean | null
          auto_response_feedback?: boolean | null
          banner_url?: string | null
          cash_drawer_enabled?: boolean | null
          city?: string | null
          country?: string | null
          created_at?: string | null
          currency?: string | null
          data_retention_days?: number | null
          description?: string | null
          email?: string | null
          eta_presets?: number[] | null
          export_enabled?: boolean | null
          feedback_enabled?: boolean | null
          feedback_thank_you_message?: string | null
          gstin?: string | null
          id?: string | null
          kds_enabled?: boolean | null
          kds_pairing_code_set_at?: string | null
          logo_url?: string | null
          loyalty_enabled?: boolean | null
          name?: string | null
          onboarding_completed?: boolean | null
          opening_hours?: Json | null
          operational_alerts_enabled?: boolean | null
          order_modification_window_minutes?: number | null
          order_timer_enabled?: boolean | null
          phone?: string | null
          points_per_currency?: number | null
          razorpay_key_id?: string | null
          razorpay_mode?: string | null
          realtime_metrics_enabled?: boolean | null
          referral_reward_points?: number | null
          seating_capacity?: number | null
          slot_capacity?: number | null
          slug?: string | null
          sound_alerts_enabled?: boolean | null
          split_bill_enabled?: boolean | null
          staff_metrics_enabled?: boolean | null
          staff_runner_enabled?: boolean | null
          state?: string | null
          stuck_kitchen_minutes?: number | null
          stuck_ready_minutes?: number | null
          stuck_unaccepted_minutes?: number | null
          table_management_enabled?: boolean | null
          table_ordering_enabled?: boolean | null
          table_qr_codes_enabled?: boolean | null
          tax_rate?: number | null
          timezone?: string | null
          updated_at?: string | null
        }
        Update: {
          accept_online_orders?: boolean | null
          accept_reservations?: boolean | null
          address?: string | null
          analytics_enabled?: boolean | null
          auto_response_feedback?: boolean | null
          banner_url?: string | null
          cash_drawer_enabled?: boolean | null
          city?: string | null
          country?: string | null
          created_at?: string | null
          currency?: string | null
          data_retention_days?: number | null
          description?: string | null
          email?: string | null
          eta_presets?: number[] | null
          export_enabled?: boolean | null
          feedback_enabled?: boolean | null
          feedback_thank_you_message?: string | null
          gstin?: string | null
          id?: string | null
          kds_enabled?: boolean | null
          kds_pairing_code_set_at?: string | null
          logo_url?: string | null
          loyalty_enabled?: boolean | null
          name?: string | null
          onboarding_completed?: boolean | null
          opening_hours?: Json | null
          operational_alerts_enabled?: boolean | null
          order_modification_window_minutes?: number | null
          order_timer_enabled?: boolean | null
          phone?: string | null
          points_per_currency?: number | null
          razorpay_key_id?: string | null
          razorpay_mode?: string | null
          realtime_metrics_enabled?: boolean | null
          referral_reward_points?: number | null
          seating_capacity?: number | null
          slot_capacity?: number | null
          slug?: string | null
          sound_alerts_enabled?: boolean | null
          split_bill_enabled?: boolean | null
          staff_metrics_enabled?: boolean | null
          staff_runner_enabled?: boolean | null
          state?: string | null
          stuck_kitchen_minutes?: number | null
          stuck_ready_minutes?: number | null
          stuck_unaccepted_minutes?: number | null
          table_management_enabled?: boolean | null
          table_ordering_enabled?: boolean | null
          table_qr_codes_enabled?: boolean | null
          tax_rate?: number | null
          timezone?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      mv_cafe_daily_stats: {
        Row: {
          avg_ticket: number | null
          cafe_id: string | null
          cancelled_orders: number | null
          paid_orders: number | null
          revenue: number | null
          stat_date: string | null
          total_orders: number | null
          unique_customers: number | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes_safe"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_stats_cache: {
        Row: {
          completedOrders: number | null
          distinctCities: number | null
          liveCafes: number | null
          menuItems: number | null
          totalOrders: number | null
          totalUsers: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      _get_push_auth: { Args: never; Returns: string }
      _is_quiet_hour: {
        Args: { _day_key: string; _qh: Json; _slot: string }
        Returns: boolean
      }
      _push_edge_url: { Args: never; Returns: string }
      _push_function_url: { Args: never; Returns: string }
      _try_close_table_session: {
        Args: { p_closed_by?: string; p_reason?: string; p_table_id: string }
        Returns: boolean
      }
      _upsert_table_session_for_order: {
        Args: {
          p_cafe_id: string
          p_customer: string
          p_order_id: string
          p_table_id: string
          p_table_no: string
        }
        Returns: string
      }
      add_to_waitlist: {
        Args: {
          _booking_date: string
          _booking_time: string
          _cafe_id: string
          _customer_name: string
          _customer_phone: string
          _customer_user_id: string
          _notes?: string
          _persons: number
          _special_requests?: string
        }
        Returns: string
      }
      adjust_loyalty_points: {
        Args: {
          _cafe_id: string
          _customer_user_id: string
          _note?: string
          _points: number
        }
        Returns: undefined
      }
      admin_change_plan: {
        Args: { _cafe_id: string; _plan_id: string }
        Returns: {
          cafe_id: string
          cancel_at_period_end: boolean
          cancelled_at: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          notes: string | null
          past_due_since: string | null
          paused_at: string | null
          paused_reason: string | null
          plan_id: string | null
          razorpay_customer_id: string | null
          razorpay_subscription_id: string | null
          status: Database["public"]["Enums"]["subscription_status"]
          subscribed_price_monthly_inr: number | null
          trial_ends_at: string | null
          trial_started_at: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "cafe_subscriptions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_extend_trial: {
        Args: { _cafe_id: string; _days: number }
        Returns: {
          cafe_id: string
          cancel_at_period_end: boolean
          cancelled_at: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          notes: string | null
          past_due_since: string | null
          paused_at: string | null
          paused_reason: string | null
          plan_id: string | null
          razorpay_customer_id: string | null
          razorpay_subscription_id: string | null
          status: Database["public"]["Enums"]["subscription_status"]
          subscribed_price_monthly_inr: number | null
          trial_ends_at: string | null
          trial_started_at: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "cafe_subscriptions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_set_subscription_status: {
        Args: {
          _cafe_id: string
          _new_status: Database["public"]["Enums"]["subscription_status"]
          _reason?: string
        }
        Returns: {
          cafe_id: string
          cancel_at_period_end: boolean
          cancelled_at: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          notes: string | null
          past_due_since: string | null
          paused_at: string | null
          paused_reason: string | null
          plan_id: string | null
          razorpay_customer_id: string | null
          razorpay_subscription_id: string | null
          status: Database["public"]["Enums"]["subscription_status"]
          subscribed_price_monthly_inr: number | null
          trial_ends_at: string | null
          trial_started_at: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "cafe_subscriptions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      advance_order_workflow: {
        Args: {
          _next_status: Database["public"]["Enums"]["order_status"]
          _order_id: string
        }
        Returns: Json
      }
      approve_redemption: {
        Args: { _redemption_id: string }
        Returns: undefined
      }
      assign_table_to_booking: {
        Args: { _booking_id: string; _table_no: string }
        Returns: {
          average_spend: number | null
          booking_date: string
          booking_time: string
          cafe_id: string
          cancellation_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_out_at: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          customer_name: string
          customer_phone: string | null
          customer_user_id: string | null
          estimated_wait_time_minutes: number | null
          id: string
          no_show_count: number
          notes: string | null
          occasion: string | null
          persons: number
          preferred_time: string | null
          requests: string[] | null
          special_requests: string | null
          status: Database["public"]["Enums"]["booking_status"]
          table_no: string | null
          total_visits: number
          updated_at: string
          waitlist_added_at: string | null
          waitlist_notes: string | null
          waitlist_position: number | null
          waitlist_promoted_at: string | null
          waitlist_status: Database["public"]["Enums"]["waitlist_status"] | null
        }
        SetofOptions: {
          from: "*"
          to: "bookings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      become_cafe_owner: { Args: never; Returns: Json }
      calculate_staff_efficiency_score: {
        Args: {
          p_avg_prep_time_seconds: number
          p_customer_satisfaction: number
          p_orders_processed: number
        }
        Returns: number
      }
      can_accept_orders: { Args: { _cafe_id: string }; Returns: boolean }
      can_user_act_on: {
        Args: { _action: string; _cafe_id: string; _user_id: string }
        Returns: boolean
      }
      cancel_booking_atomic:
        | {
            Args: { _booking_id: string }
            Returns: {
              average_spend: number | null
              booking_date: string
              booking_time: string
              cafe_id: string
              cancellation_reason: string | null
              cancelled_at: string | null
              cancelled_by: string | null
              checked_in_at: string | null
              checked_out_at: string | null
              confirmed_at: string | null
              confirmed_by: string | null
              created_at: string
              customer_name: string
              customer_phone: string | null
              customer_user_id: string | null
              estimated_wait_time_minutes: number | null
              id: string
              no_show_count: number
              notes: string | null
              occasion: string | null
              persons: number
              preferred_time: string | null
              requests: string[] | null
              special_requests: string | null
              status: Database["public"]["Enums"]["booking_status"]
              table_no: string | null
              total_visits: number
              updated_at: string
              waitlist_added_at: string | null
              waitlist_notes: string | null
              waitlist_position: number | null
              waitlist_promoted_at: string | null
              waitlist_status:
                | Database["public"]["Enums"]["waitlist_status"]
                | null
            }
            SetofOptions: {
              from: "*"
              to: "bookings"
              isOneToOne: true
              isSetofReturn: false
            }
          }
        | {
            Args: { _booking_id: string; _reason?: string }
            Returns: {
              average_spend: number | null
              booking_date: string
              booking_time: string
              cafe_id: string
              cancellation_reason: string | null
              cancelled_at: string | null
              cancelled_by: string | null
              checked_in_at: string | null
              checked_out_at: string | null
              confirmed_at: string | null
              confirmed_by: string | null
              created_at: string
              customer_name: string
              customer_phone: string | null
              customer_user_id: string | null
              estimated_wait_time_minutes: number | null
              id: string
              no_show_count: number
              notes: string | null
              occasion: string | null
              persons: number
              preferred_time: string | null
              requests: string[] | null
              special_requests: string | null
              status: Database["public"]["Enums"]["booking_status"]
              table_no: string | null
              total_visits: number
              updated_at: string
              waitlist_added_at: string | null
              waitlist_notes: string | null
              waitlist_position: number | null
              waitlist_promoted_at: string | null
              waitlist_status:
                | Database["public"]["Enums"]["waitlist_status"]
                | null
            }
            SetofOptions: {
              from: "*"
              to: "bookings"
              isOneToOne: true
              isSetofReturn: false
            }
          }
      cancel_order_by_customer: { Args: { _order_id: string }; Returns: Json }
      cancel_order_by_staff: { Args: { _order_id: string }; Returns: undefined }
      check_in_booking: {
        Args: { _booking_id: string }
        Returns: {
          average_spend: number | null
          booking_date: string
          booking_time: string
          cafe_id: string
          cancellation_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_out_at: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          customer_name: string
          customer_phone: string | null
          customer_user_id: string | null
          estimated_wait_time_minutes: number | null
          id: string
          no_show_count: number
          notes: string | null
          occasion: string | null
          persons: number
          preferred_time: string | null
          requests: string[] | null
          special_requests: string | null
          status: Database["public"]["Enums"]["booking_status"]
          table_no: string | null
          total_visits: number
          updated_at: string
          waitlist_added_at: string | null
          waitlist_notes: string | null
          waitlist_position: number | null
          waitlist_promoted_at: string | null
          waitlist_status: Database["public"]["Enums"]["waitlist_status"] | null
        }
        SetofOptions: {
          from: "*"
          to: "bookings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      check_order_rate_limit: {
        Args: { p_cafe_id: string; p_user_id: string }
        Returns: undefined
      }
      check_slot_availability: {
        Args: { _cafe_id: string; _date: string; _time: string }
        Returns: Json
      }
      claim_refund_amount: {
        Args: { _amount?: number; _order_id: string }
        Returns: Json
      }
      clock_in: { Args: never; Returns: Json }
      clock_out: { Args: { _notes?: string }; Returns: Json }
      close_cash_drawer: {
        Args: {
          _cafe_id: string
          _closing_amount: number
          _notes?: string
          _staff_user_id?: string
        }
        Returns: string
      }
      close_table_session: {
        Args: { _reason?: string; _session_id: string }
        Returns: boolean
      }
      complete_booking: {
        Args: { _booking_id: string }
        Returns: {
          average_spend: number | null
          booking_date: string
          booking_time: string
          cafe_id: string
          cancellation_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_out_at: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          customer_name: string
          customer_phone: string | null
          customer_user_id: string | null
          estimated_wait_time_minutes: number | null
          id: string
          no_show_count: number
          notes: string | null
          occasion: string | null
          persons: number
          preferred_time: string | null
          requests: string[] | null
          special_requests: string | null
          status: Database["public"]["Enums"]["booking_status"]
          table_no: string | null
          total_visits: number
          updated_at: string
          waitlist_added_at: string | null
          waitlist_notes: string | null
          waitlist_position: number | null
          waitlist_promoted_at: string | null
          waitlist_status: Database["public"]["Enums"]["waitlist_status"] | null
        }
        SetofOptions: {
          from: "*"
          to: "bookings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_booking_atomic: {
        Args: {
          _booking_date: string
          _booking_time: string
          _cafe_id: string
          _customer_name: string
          _customer_phone: string
          _customer_user_id: string
          _notes?: string
          _occasion?: string
          _persons: number
          _requests?: string[]
          _table_no?: string
        }
        Returns: string
      }
      deny_order_cancellation: {
        Args: { _order_id: string }
        Returns: undefined
      }
      deny_refund_request: {
        Args: { _order_id: string; _reason: string }
        Returns: Json
      }
      end_break: { Args: never; Returns: Json }
      export_my_data: { Args: never; Returns: Json }
      finalize_order_refund: { Args: { _order_id: string }; Returns: Json }
      gen_table_join_code: { Args: never; Returns: string }
      generate_staff_invite: {
        Args: {
          _cafe_id: string
          _label?: string
          _max_uses?: number
          _role?: string
        }
        Returns: Json
      }
      get_available_slots_for_cafe: {
        Args: { _booking_date: string; _cafe_id: string; _persons: number }
        Returns: {
          available_tables: number
          is_popular: boolean
          is_quiet_hour: boolean
          remaining_seats: number
          time_slot: string
          total_tables: number
        }[]
      }
      get_available_tables: {
        Args: {
          _booking_date?: string
          _booking_time?: string
          _cafe_id: string
          _persons: number
        }
        Returns: {
          capacity: number
          location_description: string
          status: Database["public"]["Enums"]["table_status"]
          table_id: string
          table_name: string
          table_number: string
        }[]
      }
      get_available_tables_for_booking: {
        Args: {
          _booking_date: string
          _booking_time: string
          _cafe_id: string
          _persons: number
        }
        Returns: {
          location_description: string
          seats: number
          table_id: string
          table_name: string
          table_number: string
        }[]
      }
      get_booking_analytics_dashboard: {
        Args: { _cafe_id: string; _days_back?: number }
        Returns: {
          average_party_size: number
          cancellation_rate: number
          confirmed_bookings: number
          most_popular_day: string
          no_show_count: number
          peak_hour: string
          repeat_customer_rate: number
          revenue_from_bookings: number
          total_bookings: number
          waitlist_bookings: number
        }[]
      }
      get_cash_drawer_summary: {
        Args: { _cafe_id: string; _date?: string }
        Returns: {
          cash_in: number
          cash_out: number
          closing_balance: number
          discrepancy: number
          expected_balance: number
          opening_balance: number
          total_refunds: number
          total_sales: number
        }[]
      }
      get_customer_favorites: {
        Args: { p_cafe_id?: string; p_customer_id: string }
        Returns: {
          added_at: string
          category: string
          favorite_id: string
          item_description: string
          item_image_url: string
          item_name: string
          item_price: number
          menu_item_id: string
          notes: string
        }[]
      }
      get_live_ops_board: { Args: { _cafe_id: string }; Returns: Json }
      get_my_staff_stats: { Args: { _days?: number }; Returns: Json }
      get_my_subscription: {
        Args: never
        Returns: {
          cafe_id: string
          can_accept_orders: boolean
          cancel_at_period_end: boolean
          current_period_end: string
          grace_days_remaining: number
          past_due_since: string
          plan_code: string
          plan_name: string
          price_monthly_inr: number
          status: Database["public"]["Enums"]["subscription_status"]
          subscribed_price_monthly_inr: number
          subscription_id: string
          trial_days_remaining: number
          trial_ends_at: string
          trial_started_at: string
        }[]
      }
      get_order_timer_status: {
        Args: { _cafe_id: string; _order_id: string }
        Returns: {
          elapsed_seconds: number
          expected_seconds: number
          is_paused: boolean
          is_running: boolean
          should_alert: boolean
        }[]
      }
      get_owner_analytics: {
        Args: { _cafe_id: string; _end: string; _start: string }
        Returns: Json
      }
      get_payments_dashboard: {
        Args: { _cafe_id: string; _end: string; _start: string }
        Returns: Json
      }
      get_platform_metrics: { Args: never; Returns: Json }
      get_public_platform_stats: { Args: never; Returns: Json }
      get_site_url: { Args: never; Returns: string }
      get_staff_performance: {
        Args: { _cafe_id: string; _days?: number }
        Returns: Json
      }
      get_staff_shifts: {
        Args: { _cafe_id: string; _days?: number }
        Returns: Json
      }
      get_table_session_state: {
        Args: { _cafe_id: string; _table_no: string }
        Returns: Json
      }
      get_waitlist_analytics: {
        Args: { _cafe_id: string; _end_date?: string; _start_date?: string }
        Returns: {
          average_party_size: number
          average_wait_time_minutes: number
          most_common_party_size: number
          peak_waitlist_time: string
          promotion_rate: number
          total_waitlist_bookings: number
        }[]
      }
      has_cafe_staff_role: {
        Args: {
          _cafe_id: string
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      increment_no_show_count: {
        Args: { _booking_id: string }
        Returns: {
          average_spend: number | null
          booking_date: string
          booking_time: string
          cafe_id: string
          cancellation_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_out_at: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          customer_name: string
          customer_phone: string | null
          customer_user_id: string | null
          estimated_wait_time_minutes: number | null
          id: string
          no_show_count: number
          notes: string | null
          occasion: string | null
          persons: number
          preferred_time: string | null
          requests: string[] | null
          special_requests: string | null
          status: Database["public"]["Enums"]["booking_status"]
          table_no: string | null
          total_visits: number
          updated_at: string
          waitlist_added_at: string | null
          waitlist_notes: string | null
          waitlist_position: number | null
          waitlist_promoted_at: string | null
          waitlist_status: Database["public"]["Enums"]["waitlist_status"] | null
        }
        SetofOptions: {
          from: "*"
          to: "bookings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      initiate_refund_request: { Args: { _order_id: string }; Returns: Json }
      is_active_cafe_staff: {
        Args: { _cafe_id: string; _user_id: string }
        Returns: boolean
      }
      is_cafe_owner: {
        Args: { _cafe_id: string; _user_id: string }
        Returns: boolean
      }
      is_on_shift: {
        Args: { _cafe_id: string; _user_id: string }
        Returns: boolean
      }
      is_super_admin: { Args: { _user_id?: string }; Returns: boolean }
      join_staff_with_code: {
        Args: { _code: string; _full_name?: string }
        Returns: Json
      }
      join_table_session: {
        Args: { _cafe_id: string; _join_code: string }
        Returns: string
      }
      join_waitlist: {
        Args: {
          _booking_date: string
          _booking_time: string
          _cafe_id: string
          _customer_name: string
          _customer_phone?: string
          _notes?: string
          _persons: number
        }
        Returns: {
          booking_id: string
          estimated_wait_minutes: number
          waitlist_pos: number
        }[]
      }
      kds_act_on_order: {
        Args: {
          _action: string
          _eta_minutes?: number
          _order_id: string
          _token: string
        }
        Returns: Json
      }
      kds_get_orders: { Args: { _token: string }; Returns: Json }
      kds_pair_device: {
        Args: {
          _code?: string
          _identifier?: string
          _label?: string
          _pin?: string
          _slug?: string
        }
        Returns: Json
      }
      kds_pair_device_v3: {
        Args: {
          _code?: string
          _identifier?: string
          _label?: string
          _pin?: string
          _slug?: string
        }
        Returns: Json
      }
      kds_set_credentials: {
        Args: { _cafe_id: string; _new_code: string; _new_pin: string }
        Returns: Json
      }
      leave_waitlist: {
        Args: { _booking_id: string }
        Returns: {
          average_spend: number | null
          booking_date: string
          booking_time: string
          cafe_id: string
          cancellation_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_out_at: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          customer_name: string
          customer_phone: string | null
          customer_user_id: string | null
          estimated_wait_time_minutes: number | null
          id: string
          no_show_count: number
          notes: string | null
          occasion: string | null
          persons: number
          preferred_time: string | null
          requests: string[] | null
          special_requests: string | null
          status: Database["public"]["Enums"]["booking_status"]
          table_no: string | null
          total_visits: number
          updated_at: string
          waitlist_added_at: string | null
          waitlist_notes: string | null
          waitlist_position: number | null
          waitlist_promoted_at: string | null
          waitlist_status: Database["public"]["Enums"]["waitlist_status"] | null
        }
        SetofOptions: {
          from: "*"
          to: "bookings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      list_cafes_for_admin: {
        Args: {
          _limit?: number
          _offset?: number
          _search?: string
          _status_filter?: string
        }
        Returns: {
          cafe_created_at: string
          cafe_id: string
          cafe_name: string
          cafe_slug: string
          city: string
          current_period_end: string
          owner_email: string
          owner_name: string
          plan_code: string
          subscription_status: Database["public"]["Enums"]["subscription_status"]
          total_orders: number
          total_revenue_inr: number
          trial_ends_at: string
        }[]
      }
      list_kds_devices: { Args: { _cafe_id: string }; Returns: Json }
      log_security_event: {
        Args: {
          p_details?: Json
          p_event_type: string
          p_ip_address?: unknown
          p_user_agent?: string
        }
        Returns: undefined
      }
      manager_reassign_order: {
        Args: { _new_assignee: string; _order_id: string }
        Returns: Json
      }
      mark_order_paid: { Args: { _order_id: string }; Returns: Json }
      merge_guest_into_user: {
        Args: { _email: string; _new_user_id: string; _phone: string }
        Returns: number
      }
      modify_booking_atomic: {
        Args: {
          _booking_id: string
          _new_date?: string
          _new_occasion?: string
          _new_persons?: number
          _new_requests?: string[]
          _new_table_no?: string
          _new_time?: string
        }
        Returns: {
          average_spend: number | null
          booking_date: string
          booking_time: string
          cafe_id: string
          cancellation_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_out_at: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          customer_name: string
          customer_phone: string | null
          customer_user_id: string | null
          estimated_wait_time_minutes: number | null
          id: string
          no_show_count: number
          notes: string | null
          occasion: string | null
          persons: number
          preferred_time: string | null
          requests: string[] | null
          special_requests: string | null
          status: Database["public"]["Enums"]["booking_status"]
          table_no: string | null
          total_visits: number
          updated_at: string
          waitlist_added_at: string | null
          waitlist_notes: string | null
          waitlist_position: number | null
          waitlist_promoted_at: string | null
          waitlist_status: Database["public"]["Enums"]["waitlist_status"] | null
        }
        SetofOptions: {
          from: "*"
          to: "bookings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      open_cash_drawer: {
        Args: {
          _cafe_id: string
          _notes?: string
          _opening_amount: number
          _staff_user_id?: string
        }
        Returns: string
      }
      otp_create_request: {
        Args: { _identifier?: string; _phone: string }
        Returns: Json
      }
      otp_mark_send_success: { Args: { _log_id: number }; Returns: undefined }
      otp_service_only: { Args: never; Returns: boolean }
      otp_verify_request: {
        Args: { _code: string; _phone: string }
        Returns: Json
      }
      owns_order: {
        Args: { _order_id: string; _user_id: string }
        Returns: boolean
      }
      pause_order_timer: { Args: { _order_id: string }; Returns: undefined }
      place_order_and_update_loyalty: {
        Args: {
          _cafe_id: string
          _customer_name: string
          _customer_phone: string
          _customer_user_id: string
          _items: Json
          _login_session_id?: string
          _notes: string
          _source: string
          _table_no: string
        }
        Returns: Json
      }
      promote_waitlist_booking: {
        Args: { _booking_id: string }
        Returns: boolean
      }
      record_payment_capture: {
        Args: {
          _method: string
          _order_id: string
          _paid_amount_paise?: number
          _rzp_order_id: string
          _rzp_payment_id: string
          _rzp_signature: string
        }
        Returns: Json
      }
      record_payment_refund: {
        Args: { _amount: number; _order_id: string; _refund_id: string }
        Returns: Json
      }
      redeem_reward: { Args: { _reward_id: string }; Returns: Json }
      refresh_cafe_analytics: { Args: never; Returns: undefined }
      refresh_cafe_analytics_cron: { Args: never; Returns: undefined }
      release_refund_claim: {
        Args: { _amount: number; _order_id: string }
        Returns: undefined
      }
      resume_order_timer: { Args: { _order_id: string }; Returns: undefined }
      revoke_kds_device: { Args: { _device_id: string }; Returns: Json }
      role_on_shift_count: {
        Args: {
          _cafe_id: string
          _role: Database["public"]["Enums"]["app_role"]
        }
        Returns: number
      }
      send_booking_reminder: {
        Args: { _booking_id: string; _reminder_type?: string }
        Returns: undefined
      }
      set_order_eta: {
        Args: { _minutes: number; _order_id: string }
        Returns: Json
      }
      set_payment_method: {
        Args: { _method: string; _order_id: string }
        Returns: undefined
      }
      set_staff_break: { Args: { _on_break: boolean }; Returns: undefined }
      start_break: { Args: never; Returns: Json }
      start_order_timer: {
        Args: { _expected_minutes?: number; _order_id: string }
        Returns: undefined
      }
      sweep_subscription_lifecycle: { Args: never; Returns: number }
      update_table_status: {
        Args: {
          _booking_id?: string
          _order_id?: string
          _status: Database["public"]["Enums"]["table_status"]
          _table_id: string
        }
        Returns: string
      }
    }
    Enums: {
      app_role:
        | "owner"
        | "customer"
        | "manager"
        | "cashier"
        | "chef"
        | "waiter"
        | "runner"
        | "super_admin"
      booking_status:
        | "pending"
        | "confirmed"
        | "checked_in"
        | "no_show"
        | "cancelled"
        | "completed"
        | "waitlisted"
      loyalty_txn_type: "earned" | "redeemed" | "manual"
      notification_kind:
        | "new_order"
        | "new_booking"
        | "new_customer"
        | "reward_redeemed"
        | "order_update"
        | "info"
        | "billing"
      order_priority: "low" | "normal" | "high" | "vip"
      order_source: "qr" | "app" | "walk_in" | "table"
      order_status:
        | "placed"
        | "accepted"
        | "preparing"
        | "ready"
        | "served"
        | "completed"
        | "delivered"
        | "cancelled"
      payment_status: "pending" | "paid" | "failed" | "refunded"
      redemption_status: "pending" | "redeemed" | "cancelled"
      refund_status: "none" | "requested" | "refunded" | "rejected"
      reward_kind: "points" | "visits" | "birthday" | "referral"
      subscription_status:
        | "trialing"
        | "active"
        | "past_due"
        | "cancelled"
        | "paused"
      table_status:
        | "available"
        | "occupied"
        | "reserved"
        | "cleaning"
        | "out_of_service"
      waitlist_status: "active" | "promoted" | "cancelled" | "expired"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      app_role: [
        "owner",
        "customer",
        "manager",
        "cashier",
        "chef",
        "waiter",
        "runner",
        "super_admin",
      ],
      booking_status: [
        "pending",
        "confirmed",
        "checked_in",
        "no_show",
        "cancelled",
        "completed",
        "waitlisted",
      ],
      loyalty_txn_type: ["earned", "redeemed", "manual"],
      notification_kind: [
        "new_order",
        "new_booking",
        "new_customer",
        "reward_redeemed",
        "order_update",
        "info",
        "billing",
      ],
      order_priority: ["low", "normal", "high", "vip"],
      order_source: ["qr", "app", "walk_in", "table"],
      order_status: [
        "placed",
        "accepted",
        "preparing",
        "ready",
        "served",
        "completed",
        "delivered",
        "cancelled",
      ],
      payment_status: ["pending", "paid", "failed", "refunded"],
      redemption_status: ["pending", "redeemed", "cancelled"],
      refund_status: ["none", "requested", "refunded", "rejected"],
      reward_kind: ["points", "visits", "birthday", "referral"],
      subscription_status: [
        "trialing",
        "active",
        "past_due",
        "cancelled",
        "paused",
      ],
      table_status: [
        "available",
        "occupied",
        "reserved",
        "cleaning",
        "out_of_service",
      ],
      waitlist_status: ["active", "promoted", "cancelled", "expired"],
    },
  },
} as const

