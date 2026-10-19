"use client";

import Link from "next/link";
import { Cross, ShieldCheck, Truck, RotateCcw, Phone } from "lucide-react";
import { useShippingPolicy, freeDeliveryCopy } from "@/lib/shipping-policy";

export function Footer() {
  const { data: policy } = useShippingPolicy();
  const freeDelivery = freeDeliveryCopy(policy);
  return (
    <footer className="bg-brand-900 text-brand-100 mt-16">
      <div className="container-px py-12 grid grid-cols-2 md:grid-cols-4 gap-8">
        <div className="col-span-2 md:col-span-1">
          <div className="flex items-center gap-2 font-bold text-lg text-white mb-3">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-600"><Cross className="h-4 w-4" /></span>
            FirstAid<span className="text-heal-400">Pro</span>
          </div>
          <p className="text-sm text-brand-200">India's trusted first-aid kit store. Home, office, travel, industrial & emergency preparedness kits delivered nationwide.</p>
        </div>
        <div>
          <h4 className="font-semibold text-white mb-3 text-sm">Shop</h4>
          <ul className="space-y-2 text-sm">
            <li><Link href="/products" className="hover:text-white">All Kits</Link></li>
            <li><Link href="/categories" className="hover:text-white">Categories</Link></li>
            <li><Link href="/kit-builder" className="hover:text-white">Build a Kit</Link></li>
            <li><Link href="/corporate" className="hover:text-white">Corporate Orders</Link></li>
          </ul>
        </div>
        <div>
          <h4 className="font-semibold text-white mb-3 text-sm">Support</h4>
          <ul className="space-y-2 text-sm">
            <li><Link href="/track" className="hover:text-white">Track Order</Link></li>
            <li><Link href="/account" className="hover:text-white">My Account</Link></li>
            <li><Link href="/#faq" className="hover:text-white">FAQs</Link></li>
            <li><Link href="/#contact" className="hover:text-white">Contact Us</Link></li>
          </ul>
        </div>
        <div>
          <h4 className="font-semibold text-white mb-3 text-sm">Why FirstAidPro</h4>
          <ul className="space-y-2 text-sm">
            {freeDelivery && (
              <li className="flex items-center gap-2"><Truck className="h-4 w-4 text-heal-400" /> {freeDelivery}</li>
            )}
            <li className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-heal-400" /> Genuine, certified products</li>
            <li className="flex items-center gap-2"><RotateCcw className="h-4 w-4 text-heal-400" /> Easy returns</li>
            <li className="flex items-center gap-2"><Phone className="h-4 w-4 text-heal-400" /> +91 124 400 0000</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-brand-800 py-4 text-center text-xs text-brand-300">
        © {new Date().getFullYear()} FirstAid Pro. All rights reserved. · GST compliant · Made in India
      </div>
    </footer>
  );
}
