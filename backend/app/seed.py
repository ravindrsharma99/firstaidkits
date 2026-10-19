"""Seed the database with categories, products, warehouses, inventory, coupons,
and development-only accounts. Run with:  python -m app.seed
"""

import asyncio
from decimal import Decimal
from uuid import uuid4

from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.core.security import hash_password
from app.models.catalog import Category, KitComponent, KitTemplate, Product, ProductImage
from app.models.enums import UserRole
from app.models.inventory import Inventory, Warehouse
from app.models.marketing import AdminSetting, Banner, Coupon
from app.models.shipping import DeliveryZone, PickupLocation
from app.models.user import User

CATEGORIES = [
    ("Home First-Aid Kits", "home-first-aid-kits"),
    ("Office First-Aid Kits", "office-first-aid-kits"),
    ("Travel First-Aid Kits", "travel-first-aid-kits"),
    ("Car and Vehicle First-Aid Kits", "car-vehicle-first-aid-kits"),
    ("Industrial First-Aid Kits", "industrial-first-aid-kits"),
    ("School First-Aid Kits", "school-first-aid-kits"),
    ("Sports First-Aid Kits", "sports-first-aid-kits"),
    ("Camping and Outdoor Kits", "camping-outdoor-kits"),
    ("Emergency and Disaster Preparedness Kits", "emergency-disaster-kits"),
    ("Workplace Safety Kits", "workplace-safety-kits"),
    ("Family and Child Safety Kits", "family-child-safety-kits"),
    ("First-Aid Kit Refills", "first-aid-kit-refills"),
    ("Individual Medical Supplies", "individual-medical-supplies"),
]

PRODUCTS = [
    # (name, category_slug, price, mrp, brand, weight_g, rx, description)
    ("Basic Home First-Aid Kit — 40 Items", "home-first-aid-kits", 449, 699, "SafeCare", 600, False, "A compact, wall-mountable kit covering everyday scrapes, cuts, and burns for a family of four."),
    ("Premium Home First-Aid Kit — 80 Items", "home-first-aid-kits", 999, 1499, "SafeCare", 1200, False, "Comprehensive home kit with trauma dressings, splints, and a digital thermometer."),
    ("Family & Child Safety Kit", "family-child-safety-kits", 749, 1099, "MediPro", 900, False, "Child-safe essentials including adhesive bandages, saline, and a baby thermometer."),
    ("Office First-Aid Kit — 25 Person", "office-first-aid-kits", 1899, 2599, "MediPro", 3500, False, "Workplace-compliant kit sized for up to 25 employees, wall cabinet included."),
    ("Office First-Aid Kit — 50 Person", "office-first-aid-kits", 2999, 3999, "MediPro", 5500, False, "Bulk office kit meeting Factories Act basic requirements for mid-size offices."),
    ("Travel First-Aid Kit — Compact", "travel-first-aid-kits", 349, 549, "TrailSafe", 350, False, "TSA-friendly pouch with essentials for trips and holidays."),
    ("Car & Vehicle Emergency Kit", "car-vehicle-first-aid-kits", 599, 899, "AutoMed", 800, False, "Windshield-ready kit with reflective triangle, torch, and first-aid basics."),
    ("Industrial Safety First-Aid Kit", "industrial-first-aid-kits", 3499, 4499, "SafeCare", 6500, False, "Heavy-duty kit with burn gel, eye wash, and PPE for factory floors."),
    ("School First-Aid Kit — Classroom", "school-first-aid-kits", 1299, 1799, "EduCare", 2200, False, "Classroom kit with easy-clean contents and a quick-reference guide."),
    ("Sports First-Aid Kit — Team", "sports-first-aid-kits", 1599, 2199, "TrailSafe", 1800, False, "Pitch-side kit with cold packs, crepe bandages, and tape."),
    ("Camping & Outdoor Emergency Kit", "camping-outdoor-kits", 1199, 1699, "TrailSafe", 1400, False, "Weatherproof box with emergency blanket, whistle, and trauma dressing."),
    ("Disaster Preparedness Kit — 72 Hour", "emergency-disaster-kits", 4999, 6499, "ReadyIndia", 8000, False, "72-hour survival kit with water, rations, torch, and first-aid module."),
    ("Workplace Safety Kit — Heavy", "workplace-safety-kits", 3999, 5199, "SafeCare", 7000, False, "OSHA-aligned safety station with eyewash and burn treatment."),
    ("Home Kit Refill Pack", "first-aid-kit-refills", 299, 449, "SafeCare", 500, False, "Refill pack to restock a standard home kit."),
    ("Sterile Gauze Swabs (Pack of 20)", "individual-medical-supplies", 149, 199, "MediPro", 200, False, "Individually wrapped sterile gauze swabs."),
    ("Adhesive Bandages Assorted (100 ct)", "individual-medical-supplies", 129, 179, "SafeCare", 150, False, "Water-resistant assorted adhesive bandages."),
    ("Digital Thermometer", "individual-medical-supplies", 299, 449, "MediPro", 120, False, "Fast-read digital thermometer with fever alarm."),
    ("Antiseptic Liquid 100ml", "individual-medical-supplies", 99, 139, "SafeCare", 150, False, "Povidone-iodine antiseptic for minor wounds."),
    ("Crepe Bandage 10cm", "individual-medical-supplies", 89, 119, "MediPro", 100, False, "Reusable crepe compression bandage."),
    ("Emergency Mylar Blanket", "camping-outdoor-kits", 79, 119, "TrailSafe", 80, False, "Compact thermal blanket for hypothermia prevention."),
    ("Burn Gel Sachet (Pack of 6)", "individual-medical-supplies", 199, 269, "SafeCare", 120, False, "Soothing hydrogel burn sachets."),
    ("N95 Respirator Mask (Pack of 5)", "individual-medical-supplies", 349, 499, "MediPro", 150, False, "Certified N95 respirator masks."),
    ("Disposable Gloves Nitrile (Pair)", "individual-medical-supplies", 49, 69, "SafeCare", 50, False, "Powder-free nitrile examination gloves."),
    ("Pocket CPR Mask with Filter", "sports-first-aid-kits", 449, 599, "MediPro", 100, False, "Barrier mask with one-way filter for safe resuscitation."),
    ("Glucose Tablets (Tube of 10)", "individual-medical-supplies", 119, 159, "MediPro", 80, False, "Fast-acting glucose tablets for hypoglycaemia."),
    ("Sterile Saline Eyewash 250ml", "individual-medical-supplies", 169, 229, "SafeCare", 300, False, "Isotonic saline eyewash bottle."),
    ("Emergency First-Aid Manual", "individual-medical-supplies", 199, 299, "ReadyIndia", 250, False, "Illustrated guide to common first-aid scenarios."),
    ("Tourniquet — Windlass Type", "industrial-first-aid-kits", 549, 699, "SafeCare", 150, True, "Windlass tourniquet for severe limb bleeding. Prescription item for controlled sale."),
    ("Splint Roll — Mouldable", "sports-first-aid-kits", 329, 429, "TrailSafe", 300, False, "Mouldable finger and limb splint."),
]

# Kit manifests: exactly what comes inside each product. Keys are product names
# (unique). Lines with a claim of "— N Items"/"Pack of N" in the product name
# sum to N. Consumables/single supplies get a short, factual manifest too.
CONTENTS: dict[str, list[dict]] = {
    "Basic Home First-Aid Kit — 40 Items": [
        {"qty": 15, "name": "Adhesive bandages (assorted sizes)"},
        {"qty": 10, "name": "Sterile gauze pads 10 × 10 cm"},
        {"qty": 5, "name": "Antiseptic alcohol wipes"},
        {"qty": 4, "name": "Wound closure strips"},
        {"qty": 2, "name": "Crepe bandage 5 cm"},
        {"qty": 1, "name": "Microporous surgical tape"},
        {"qty": 1, "name": "Disposable gloves (2 pairs)"},
        {"qty": 1, "name": "First-aid guide booklet"},
        {"qty": 1, "name": "Wall-mountable storage box"},
        {"qty": 1, "name": "Steel scissors"},
    ],
    "Premium Home First-Aid Kit — 80 Items": [
        {"qty": 20, "name": "Adhesive bandages (assorted sizes)"},
        {"qty": 15, "name": "Sterile gauze pads 10 × 10 cm"},
        {"qty": 10, "name": "Alcohol prep pads"},
        {"qty": 6, "name": "Wound closure strips"},
        {"qty": 5, "name": "Cotton swabs (packs)"},
        {"qty": 4, "name": "Microporous tape rolls"},
        {"qty": 3, "name": "Crepe bandage 10 cm"},
        {"qty": 3, "name": "Safety pins (pack)"},
        {"qty": 2, "name": "Triangular bandages"},
        {"qty": 1, "name": "Digital thermometer"},
        {"qty": 1, "name": "Instant cold pack"},
        {"qty": 1, "name": "Burn gel tube 20 g"},
        {"qty": 1, "name": "Antiseptic liquid 100 ml"},
        {"qty": 1, "name": "Sterile saline 250 ml"},
        {"qty": 1, "name": "Trauma dressing 10 × 20 cm"},
        {"qty": 1, "name": "Storage case with compartments"},
    ],
    "Family & Child Safety Kit": [
        {"qty": 25, "name": "Cartoon adhesive bandages (hypoallergenic)"},
        {"qty": 10, "name": "Sterile gauze pads 7.5 × 7.5 cm"},
        {"qty": 6, "name": "Antiseptic wipes"},
        {"qty": 2, "name": "Finger cots"},
        {"qty": 1, "name": "Soft-tip digital thermometer"},
        {"qty": 1, "name": "Saline wash 15 ml"},
        {"qty": 1, "name": "Gentle cleansing wipes (pack of 10)"},
        {"qty": 1, "name": "Parents' first-aid guide"},
    ],
    "Office First-Aid Kit — 25 Person": [
        {"qty": 40, "name": "Adhesive bandages"},
        {"qty": 25, "name": "Sterile gauze pads 10 × 10 cm"},
        {"qty": 20, "name": "Alcohol prep pads"},
        {"qty": 10, "name": "Wound closure strips"},
        {"qty": 5, "name": "Crepe bandage 10 cm"},
        {"qty": 3, "name": "Triangular bandages"},
        {"qty": 2, "name": "Roller gauze 7.5 cm"},
        {"qty": 1, "name": "Digital thermometer"},
        {"qty": 1, "name": "Antiseptic liquid 250 ml"},
        {"qty": 1, "name": "Burn dressing 10 × 10 cm"},
        {"qty": 1, "name": "Emergency eyewash 250 ml"},
        {"qty": 1, "name": "First-aid scissors"},
        {"qty": 1, "name": "Disposable gloves (box of 20)"},
        {"qty": 1, "name": "Wall cabinet (metal, lockable)"},
        {"qty": 1, "name": "Contents inspection checklist"},
    ],
    "Office First-Aid Kit — 50 Person": [
        {"qty": 60, "name": "Adhesive bandages"},
        {"qty": 40, "name": "Sterile gauze pads 10 × 10 cm"},
        {"qty": 30, "name": "Alcohol prep pads"},
        {"qty": 15, "name": "Wound closure strips"},
        {"qty": 8, "name": "Crepe bandage 10 cm"},
        {"qty": 5, "name": "Roller gauze 7.5 cm"},
        {"qty": 4, "name": "Triangular bandages"},
        {"qty": 2, "name": "Burn dressings 10 × 10 cm"},
        {"qty": 2, "name": "Instant cold packs"},
        {"qty": 1, "name": "Digital thermometer"},
        {"qty": 1, "name": "Antiseptic liquid 500 ml"},
        {"qty": 1, "name": "Emergency eyewash 500 ml"},
        {"qty": 1, "name": "First-aid scissors"},
        {"qty": 1, "name": "Disposable gloves (box of 50)"},
        {"qty": 1, "name": "Emergency mylar blanket"},
        {"qty": 1, "name": "Large wall cabinet (metal, lockable)"},
        {"qty": 1, "name": "Contents inspection checklist"},
    ],
    "Travel First-Aid Kit — Compact": [
        {"qty": 10, "name": "Adhesive bandages"},
        {"qty": 6, "name": "Sterile gauze pads 7.5 × 7.5 cm"},
        {"qty": 5, "name": "Antiseptic wipes"},
        {"qty": 4, "name": "ORS sachets"},
        {"qty": 2, "name": "Blister plasters"},
        {"qty": 2, "name": "Disposable glove pairs"},
        {"qty": 1, "name": "Crepe bandage 5 cm"},
        {"qty": 1, "name": "Microporous tape"},
        {"qty": 1, "name": "Safety pins (pack of 6)"},
        {"qty": 1, "name": "Water-resistant zip pouch"},
    ],
    "Car & Vehicle Emergency Kit": [
        {"qty": 1, "name": "Reflective warning triangle"},
        {"qty": 1, "name": "LED torch (batteries included)"},
        {"qty": 15, "name": "Adhesive bandages"},
        {"qty": 8, "name": "Sterile gauze pads 10 × 10 cm"},
        {"qty": 5, "name": "Antiseptic wipes"},
        {"qty": 2, "name": "Disposable glove pairs"},
        {"qty": 1, "name": "Crepe bandage 10 cm"},
        {"qty": 1, "name": "Triangular bandage"},
        {"qty": 1, "name": "Emergency mylar blanket"},
        {"qty": 1, "name": "Emergency whistle"},
        {"qty": 1, "name": "Vehicle first-aid guide"},
        {"qty": 1, "name": "Carry bag (high-visibility)"},
    ],
    "Industrial Safety First-Aid Kit": [
        {"qty": 30, "name": "Adhesive bandages"},
        {"qty": 20, "name": "Sterile gauze pads 10 × 10 cm"},
        {"qty": 10, "name": "Wound closure strips"},
        {"qty": 6, "name": "Burn gel dressings"},
        {"qty": 4, "name": "Eyewash bottles 250 ml"},
        {"qty": 3, "name": "Crepe bandage 10 cm"},
        {"qty": 2, "name": "Trauma dressings 10 × 20 cm"},
        {"qty": 2, "name": "Triangular bandages"},
        {"qty": 5, "name": "Resealable waste bags"},
        {"qty": 1, "name": "Eyewash bottle 500 ml"},
        {"qty": 1, "name": "Windlass tourniquet"},
        {"qty": 1, "name": "PPE set (goggles + masks, pack of 5)"},
        {"qty": 1, "name": "Heavy-duty storage case"},
        {"qty": 1, "name": "Restock checklist"},
    ],
    "School First-Aid Kit — Classroom": [
        {"qty": 30, "name": "Colourful adhesive bandages"},
        {"qty": 15, "name": "Sterile gauze pads 10 × 10 cm"},
        {"qty": 10, "name": "Antiseptic wipes"},
        {"qty": 3, "name": "Crepe bandage 7.5 cm"},
        {"qty": 2, "name": "Instant cold packs"},
        {"qty": 2, "name": "Triangular bandages"},
        {"qty": 1, "name": "Digital thermometer"},
        {"qty": 1, "name": "Antiseptic liquid 100 ml"},
        {"qty": 1, "name": "First-aid scissors"},
        {"qty": 1, "name": "Disposable gloves (box of 20)"},
        {"qty": 1, "name": "Quick-reference wall poster"},
        {"qty": 1, "name": "Classroom kit guide"},
    ],
    "Sports First-Aid Kit — Team": [
        {"qty": 10, "name": "Fabric waterproof adhesive bandages"},
        {"qty": 6, "name": "Sterile gauze pads 10 × 10 cm"},
        {"qty": 6, "name": "Blister plasters"},
        {"qty": 4, "name": "Instant cold packs"},
        {"qty": 3, "name": "Crepe bandage 10 cm"},
        {"qty": 2, "name": "Elastic cohesive bandages 7.5 cm"},
        {"qty": 2, "name": "Triangular bandages"},
        {"qty": 1, "name": "Athletic tape 3.8 cm roll"},
        {"qty": 1, "name": "Skin cleansing wipes (pack of 20)"},
        {"qty": 1, "name": "Antiseptic spray 60 ml"},
        {"qty": 1, "name": "Whistle"},
        {"qty": 1, "name": "Team carry bag"},
    ],
    "Camping & Outdoor Emergency Kit": [
        {"qty": 10, "name": "Adhesive bandages"},
        {"qty": 6, "name": "Sterile gauze pads 10 × 10 cm"},
        {"qty": 5, "name": "Emergency water pouches 500 ml"},
        {"qty": 2, "name": "Trauma dressings 10 × 20 cm"},
        {"qty": 2, "name": "Glow sticks"},
        {"qty": 1, "name": "Crepe bandage 10 cm"},
        {"qty": 1, "name": "Triangular bandage"},
        {"qty": 1, "name": "Emergency mylar blanket"},
        {"qty": 1, "name": "Waterproof matches"},
        {"qty": 1, "name": "Emergency whistle"},
        {"qty": 1, "name": "LED torch"},
        {"qty": 1, "name": "Weatherproof hard case"},
    ],
    "Disaster Preparedness Kit — 72 Hour": [
        {"qty": 30, "name": "Emergency drinking water pouches 500 ml"},
        {"qty": 12, "name": "Food ration bars (400 kcal each)"},
        {"qty": 5, "name": "Dust masks"},
        {"qty": 4, "name": "Emergency mylar blankets"},
        {"qty": 4, "name": "Sanitising tablets (packs)"},
        {"qty": 1, "name": "First-aid module (30 pieces)"},
        {"qty": 1, "name": "Hand-crank + solar emergency radio"},
        {"qty": 1, "name": "LED torch"},
        {"qty": 1, "name": "Multi-tool"},
        {"qty": 1, "name": "Whistle"},
        {"qty": 1, "name": "Paracord 10 m"},
        {"qty": 1, "name": "Wet wipes (pack of 30)"},
        {"qty": 1, "name": "Carry backpack (72-hour)"},
    ],
    "Workplace Safety Kit — Heavy": [
        {"qty": 40, "name": "Adhesive bandages"},
        {"qty": 25, "name": "Sterile gauze pads 10 × 10 cm"},
        {"qty": 10, "name": "Wound closure strips"},
        {"qty": 8, "name": "Burn gel dressings"},
        {"qty": 5, "name": "Disposable gloves (packs)"},
        {"qty": 4, "name": "Eyewash bottles 250 ml"},
        {"qty": 3, "name": "Crepe bandage 10 cm"},
        {"qty": 2, "name": "Trauma dressings 10 × 20 cm"},
        {"qty": 1, "name": "Emergency eyewash station 500 ml"},
        {"qty": 1, "name": "Windlass tourniquet"},
        {"qty": 1, "name": "Safety goggles"},
        {"qty": 1, "name": "CPR face shield"},
        {"qty": 1, "name": "Steel wall-mount station"},
        {"qty": 1, "name": "Inspection logbook"},
    ],
    "Home Kit Refill Pack": [
        {"qty": 20, "name": "Adhesive bandages"},
        {"qty": 15, "name": "Sterile gauze pads 10 × 10 cm"},
        {"qty": 10, "name": "Antiseptic wipes"},
        {"qty": 5, "name": "Wound closure strips"},
        {"qty": 3, "name": "Microporous tape rolls"},
        {"qty": 2, "name": "Crepe bandage 5 cm"},
        {"qty": 2, "name": "Disposable glove pairs"},
        {"qty": 1, "name": "Antiseptic liquid 100 ml"},
        {"qty": 1, "name": "Burn gel tube 20 g"},
        {"qty": 1, "name": "Restock checklist"},
    ],
    "Sterile Gauze Swabs (Pack of 20)": [
        {"qty": 20, "name": "Sterile gauze swabs 10 × 10 cm (12-ply, individually wrapped)"},
    ],
    "Adhesive Bandages Assorted (100 ct)": [
        {"qty": 100, "name": "Adhesive bandages (strips, spots, knuckle and fingertip shapes)"},
    ],
    "Digital Thermometer": [
        {"qty": 1, "name": "Digital thermometer"},
        {"qty": 1, "name": "Battery (pre-installed)"},
        {"qty": 1, "name": "Protective storage case"},
        {"qty": 1, "name": "Instruction leaflet"},
    ],
    "Antiseptic Liquid 100ml": [
        {"qty": 1, "name": "Povidone-iodine 5% w/v antiseptic, 100 ml bottle"},
        {"qty": 1, "name": "Measuring cap"},
    ],
    "Crepe Bandage 10cm": [
        {"qty": 1, "name": "Crepe bandage 10 cm × 4 m (washable, reusable)"},
    ],
    "Emergency Mylar Blanket": [
        {"qty": 1, "name": "Mylar emergency blanket 210 × 160 cm"},
        {"qty": 1, "name": "Carry pouch"},
    ],
    "Burn Gel Sachet (Pack of 6)": [
        {"qty": 6, "name": "Burn gel sachets 10 g (hydrogel)"},
        {"qty": 1, "name": "Usage instruction slip"},
    ],
    "N95 Respirator Mask (Pack of 5)": [
        {"qty": 5, "name": "N95 respirator masks (IS 9473 certified)"},
        {"qty": 1, "name": "Resealable storage pouch"},
    ],
    "Disposable Gloves Nitrile (Pair)": [
        {"qty": 2, "name": "Nitrile examination gloves, powder-free"},
    ],
    "Pocket CPR Mask with Filter": [
        {"qty": 1, "name": "CPR pocket mask (adult size)"},
        {"qty": 1, "name": "One-way filter valve"},
        {"qty": 1, "name": "Carry case"},
    ],
    "Glucose Tablets (Tube of 10)": [
        {"qty": 10, "name": "Glucose tablets 4 g (orange flavour)"},
        {"qty": 1, "name": "Dispenser tube"},
    ],
    "Sterile Saline Eyewash 250ml": [
        {"qty": 1, "name": "Sterile normal saline eyewash 250 ml"},
        {"qty": 1, "name": "Eye cup"},
    ],
    "Emergency First-Aid Manual": [
        {"qty": 1, "name": "Illustrated first-aid manual, 120 pages"},
        {"qty": 1, "name": "Emergency contact card"},
    ],
    "Tourniquet — Windlass Type": [
        {"qty": 1, "name": "Windlass tourniquet (6.5 cm strap, steel windlass)"},
        {"qty": 1, "name": "Time-label tag"},
        {"qty": 1, "name": "Instruction card"},
    ],
    "Splint Roll — Mouldable": [
        {"qty": 1, "name": "Mouldable splint roll 90 × 11 cm"},
        {"qty": 1, "name": "Cohesive wrap 7.5 cm"},
        {"qty": 1, "name": "Instruction card"},
    ],
}

WAREHOUSES = [
    ("Delhi NCR Hub", "DEL-01", "Sector 18, Gurugram", "Gurugram", "Haryana", "122015"),
    ("Mumbai Hub", "MUM-01", "Andheri East", "Mumbai", "Maharashtra", "400069"),
    ("Bengaluru Hub", "BLR-01", "Whitefield", "Bengaluru", "Karnataka", "560066"),
]


async def seed() -> None:
    async with AsyncSessionLocal() as db:
        existing = (await db.execute(select(Product).limit(1))).scalar_one_or_none()
        if existing:
            print("Database already seeded — skipping.")
            return

        # Users
        admin = User(id=str(uuid4()), email="admin@firstaidpro.in", full_name="Site Admin", hashed_password=hash_password("Admin@12345"), role=UserRole.ADMIN.value, is_active=True, is_verified=True)
        reviewer = User(id=str(uuid4()), email="reviewer@firstaidpro.in", full_name="Dr. Pharmacist", hashed_password=hash_password("Review@12345"), role=UserRole.PRESCRIPTION_REVIEWER.value, is_active=True, is_verified=True)
        customer = User(id=str(uuid4()), email="customer@firstaidpro.in", full_name="Demo Customer", hashed_password=hash_password("Customer@12345"), role=UserRole.CUSTOMER.value, is_active=True, is_verified=True)
        db.add_all([admin, reviewer, customer])

        # Warehouses
        warehouses = []
        for name, code, addr, city, state, pin in WAREHOUSES:
            w = Warehouse(id=str(uuid4()), name=name, code=code, address_line=addr, city=city, state=state, pincode=pin)
            warehouses.append(w)
            db.add(w)

        # Categories
        cat_map: dict[str, Category] = {}
        for i, (name, slug) in enumerate(CATEGORIES):
            c = Category(id=str(uuid4()), name=name, slug=slug, description=f"{name} for home, office, travel and industrial use.", image_url=f"/images/categories/{slug}.svg", sort_order=i)
            cat_map[slug] = c
            db.add(c)

        # Products + inventory
        for name, slug, price, mrp, brand, weight, rx, desc in PRODUCTS:
            cat = cat_map.get(slug)
            p = Product(
                id=str(uuid4()),
                category_id=cat.id if cat else None,
                name=name,
                slug=_slugify(name),
                description=desc,
                sku="SKU-" + _slugify(name).upper()[:24],
                brand=brand,
                price=Decimal(price),
                mrp=Decimal(mrp),
                weight_grams=weight,
                requires_prescription=rx,
                is_custom_kit_component="Individual" in slug or "refill" in slug,
            )
            p.images.append(ProductImage(id=str(uuid4()), url=f"/images/products/{_slugify(name)}.svg", alt_text=name))
            db.add(p)
            # Distribute stock across the first two warehouses.
            for w in warehouses[:2]:
                db.add(Inventory(id=str(uuid4()), product_id=p.id, warehouse_id=w.id, quantity_on_hand=100, quantity_reserved=0, reorder_level=10))

        # Coupons
        db.add(Coupon(id=str(uuid4()), code="WELCOME10", description="10% off your first order", discount_type="percentage", discount_value=Decimal("10"), max_discount_amount=Decimal("200"), min_order_amount=Decimal("200"), usage_limit=1000, is_active=True))
        db.add(Coupon(id=str(uuid4()), code="SAVE50", description="Flat ₹50 off above ₹500", discount_type="flat", discount_value=Decimal("50"), min_order_amount=Decimal("500"), usage_limit=500, is_active=True))

        # Delivery zones (base courier charges by PIN prefix)
        zones = [
            ("North", "1", "standard", "45.00"),
            ("South", "5", "standard", "55.00"),
            ("West", "4", "standard", "50.00"),
            ("East", "7", "standard", "60.00"),
        ]
        for name, prefix, method, charge in zones:
            db.add(DeliveryZone(id=str(uuid4()), name=name, pincode_prefix=prefix, delivery_method=method, base_charge=Decimal(charge), cod_allowed=True, eta_days_min=2, eta_days_max=5))

        db.add(PickupLocation(id=str(uuid4()), name="Gurugram Store", address_line="Sector 18 Market", city="Gurugram", state="Haryana", pincode="122015", phone="+911244000000"))
        db.add(Banner(id=str(uuid4()), title="Be Ready for Anything", subtitle="Trusted first-aid kits for home, office & travel", image_url="/images/hero.svg", placement="home_hero", sort_order=0))
        db.add(AdminSetting(key="free_shipping_threshold", value="400.00", description="Free delivery applies when eligible subtotal is strictly greater than this"))
        db.add(AdminSetting(key="free_shipping_enabled", value="true", description="Master switch for the free-delivery promotion"))

        await db.commit()
        print("Seed complete.")
        print("  Admin login:    admin@firstaidpro.in / Admin@12345")
        print("  Reviewer login: reviewer@firstaidpro.in / Review@12345")
        print("  Customer login: customer@firstaidpro.in / Customer@12345")


def _slugify(text: str) -> str:
    import re

    text = text.lower().replace("&", "and")
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text


if __name__ == "__main__":
    asyncio.run(seed())
