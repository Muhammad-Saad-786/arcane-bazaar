// Keep the catalog projection aligned with 202612220000_profile_privacy.sql.
// In particular, never retrieve private delivery data with storefront results.
export const listingFields =
  "id,seller_id,game_id,category_id,title,description,price,currency,rank,level,server,hero_count,skin_count,collector_count,legend_count,status,approval_status,is_featured,views,sales,delivery_type,created_at,updated_at,featured_until,instant_delivery,delivery_time,amount_options,service_type,target_rank,item_name,quantity,delivery_method,region,platform";
