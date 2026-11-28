// Sample products loaded by `npm run seed`. Brands and models are made up.
// Prices are in paise and include GST, the way Indian shops show them.

import type { SeedProduct } from './types.ts';

const rupees = (amount: number): number => amount * 100;

export const SEED_PRODUCTS: SeedProduct[] = [
  // Mobiles
  {
    _id: 'MOB-1001', category: 'mobiles', brand: 'Zentro', name: 'Zentro Nova 5G',
    description: '6.5 inch AMOLED screen, 128 GB storage and a 50 MP main camera.',
    highlights: ['8 GB RAM', '128 GB storage', '5000 mAh battery', '33 W fast charging'],
    pricePaise: rupees(24999), mrpPaise: rupees(29999), stock: 25,
  },
  {
    _id: 'MOB-1002', category: 'mobiles', brand: 'Zentro', name: 'Zentro Nova 5G Pro',
    description: '6.7 inch curved AMOLED, 256 GB storage and a 3x zoom camera.',
    highlights: ['12 GB RAM', '256 GB storage', '5100 mAh battery', '67 W fast charging'],
    pricePaise: rupees(34999), mrpPaise: rupees(39999), stock: 15,
  },
  {
    _id: 'MOB-1003', category: 'mobiles', brand: 'Kavya', name: 'Kavya A14',
    description: 'A simple phone with a big battery for calls, chats and videos.',
    highlights: ['4 GB RAM', '64 GB storage', '6000 mAh battery', 'Dual SIM'],
    pricePaise: rupees(9499), mrpPaise: rupees(11999), stock: 60,
  },
  {
    _id: 'MOB-1004', category: 'mobiles', brand: 'Kavya', name: 'Kavya A24 5G',
    description: '90 Hz screen, 5G on both SIMs and a 50 MP camera.',
    highlights: ['6 GB RAM', '128 GB storage', '5000 mAh battery', '90 Hz display'],
    pricePaise: rupees(13999), mrpPaise: rupees(16999), stock: 40,
  },
  {
    _id: 'MOB-1005', category: 'mobiles', brand: 'Orbit', name: 'Orbit X Fold',
    description: 'Foldable phone that opens into a 7.6 inch tablet.',
    highlights: ['12 GB RAM', '512 GB storage', '4400 mAh battery', 'Foldable display'],
    pricePaise: rupees(129999), mrpPaise: rupees(149999), stock: 4,
  },
  {
    _id: 'MOB-1006', category: 'mobiles', brand: 'Orbit', name: 'Orbit X1',
    description: 'Flagship phone with a 120 Hz screen and a 200 MP camera.',
    highlights: ['16 GB RAM', '512 GB storage', '5000 mAh battery', '120 Hz display'],
    pricePaise: rupees(74999), mrpPaise: rupees(84999), stock: 10,
  },
  {
    _id: 'MOB-1007', category: 'mobiles', brand: 'Pulse', name: 'Pulse Lite',
    description: 'Compact 6.1 inch phone that fits in one hand.',
    highlights: ['6 GB RAM', '128 GB storage', '4500 mAh battery', 'Compact size'],
    pricePaise: rupees(17999), mrpPaise: rupees(19999), stock: 30,
  },
  {
    _id: 'MOB-1008', category: 'mobiles', brand: 'Pulse', name: 'Pulse Play 5G',
    description: 'Gaming phone with a cooling chamber and shoulder triggers.',
    highlights: ['12 GB RAM', '256 GB storage', '6000 mAh battery', '144 Hz display'],
    pricePaise: rupees(42999), mrpPaise: rupees(47999), stock: 3,
  },

  // TVs
  {
    _id: 'TV-2001', category: 'tvs', brand: 'Vistara', name: 'Vistara 43 inch 4K Smart TV',
    description: '43 inch 4K LED TV with built-in apps and voice remote.',
    highlights: ['4K UHD', 'HDR10', '20 W speakers', '3 HDMI ports'],
    pricePaise: rupees(27999), mrpPaise: rupees(34999), stock: 20,
  },
  {
    _id: 'TV-2002', category: 'tvs', brand: 'Vistara', name: 'Vistara 55 inch 4K Smart TV',
    description: '55 inch 4K LED TV with Dolby Audio and a slim bezel.',
    highlights: ['4K UHD', 'Dolby Audio', '30 W speakers', 'Slim bezel'],
    pricePaise: rupees(41999), mrpPaise: rupees(52999), stock: 12,
  },
  {
    _id: 'TV-2003', category: 'tvs', brand: 'Lumen', name: 'Lumen 65 inch QLED TV',
    description: '65 inch QLED with deep colours and 120 Hz for sport and games.',
    highlights: ['QLED', '120 Hz', 'Dolby Vision', '40 W speakers'],
    pricePaise: rupees(84999), mrpPaise: rupees(109999), stock: 6,
  },
  {
    _id: 'TV-2004', category: 'tvs', brand: 'Lumen', name: 'Lumen 75 inch OLED TV',
    description: '75 inch OLED with true blacks, for a large living room.',
    highlights: ['OLED', '120 Hz', 'Dolby Atmos', '4 HDMI 2.1 ports'],
    pricePaise: rupees(229999), mrpPaise: rupees(279999), stock: 2,
  },
  {
    _id: 'TV-2005', category: 'tvs', brand: 'Neo', name: 'Neo 32 inch HD Ready TV',
    description: '32 inch LED TV for a bedroom or a small hall.',
    highlights: ['HD Ready', '20 W speakers', '2 HDMI ports', 'USB playback'],
    pricePaise: rupees(10999), mrpPaise: rupees(13999), stock: 35,
  },
  {
    _id: 'TV-2006', category: 'tvs', brand: 'Neo', name: 'Neo 40 inch Full HD Smart TV',
    description: '40 inch Full HD smart TV with screen mirroring.',
    highlights: ['Full HD', 'Smart apps', 'Screen mirroring', '24 W speakers'],
    pricePaise: rupees(16499), mrpPaise: rupees(19999), stock: 18,
  },
  {
    _id: 'TV-2007', category: 'tvs', brand: 'Vistara', name: 'Vistara 50 inch 4K Google TV',
    description: '50 inch 4K TV with Google TV and hands-free voice control.',
    highlights: ['4K UHD', 'Google TV', 'Hands-free voice', '24 W speakers'],
    pricePaise: rupees(32999), mrpPaise: rupees(42999), stock: 9,
  },
  {
    _id: 'TV-2008', category: 'tvs', brand: 'Lumen', name: 'Lumen 55 inch Mini LED TV',
    description: '55 inch Mini LED with high brightness for sunny rooms.',
    highlights: ['Mini LED', '1500 nits', '144 Hz', 'Dolby Vision IQ'],
    pricePaise: rupees(69999), mrpPaise: rupees(89999), stock: 5,
  },

  // Fashion
  {
    _id: 'FAS-3001', category: 'fashion', brand: 'Indigo Loom', name: 'Men Cotton Kurta',
    description: 'Straight cut cotton kurta in navy blue, sizes S to XXL.',
    highlights: ['100% cotton', 'Machine wash', 'Regular fit', 'Navy blue'],
    pricePaise: rupees(899), mrpPaise: rupees(1499), stock: 80,
  },
  {
    _id: 'FAS-3002', category: 'fashion', brand: 'Indigo Loom', name: 'Women Printed Anarkali Kurta',
    description: 'Flared rayon kurta with a block print, sizes XS to XL.',
    highlights: ['Rayon', 'Hand wash', 'Flared fit', 'Block print'],
    pricePaise: rupees(1299), mrpPaise: rupees(2199), stock: 50,
  },
  {
    _id: 'FAS-3003', category: 'fashion', brand: 'Street Raga', name: 'Men Slim Fit Jeans',
    description: 'Stretch denim jeans in a dark wash, waist 28 to 38.',
    highlights: ['Stretch denim', 'Slim fit', 'Dark wash', '5 pockets'],
    pricePaise: rupees(1599), mrpPaise: rupees(2499), stock: 45,
  },
  {
    _id: 'FAS-3004', category: 'fashion', brand: 'Street Raga', name: 'Unisex Oversized T-shirt',
    description: 'Heavy cotton oversized tee with a drop shoulder.',
    highlights: ['240 GSM cotton', 'Oversized fit', 'Drop shoulder', 'Pre-shrunk'],
    pricePaise: rupees(449), mrpPaise: rupees(799), stock: 120,
  },
  {
    _id: 'FAS-3005', category: 'fashion', brand: 'Saanjh', name: 'Women Banarasi Silk Saree',
    description: 'Banarasi art silk saree with zari border and blouse piece.',
    highlights: ['Art silk', 'Zari border', 'Blouse piece included', 'Dry clean'],
    pricePaise: rupees(3499), mrpPaise: rupees(5999), stock: 15,
  },
  {
    _id: 'FAS-3006', category: 'fashion', brand: 'Saanjh', name: 'Men Nehru Jacket',
    description: 'Textured Nehru jacket for weddings and festivals.',
    highlights: ['Poly silk', 'Mandarin collar', 'Regular fit', 'Dry clean'],
    pricePaise: rupees(1899), mrpPaise: rupees(2999), stock: 22,
  },
  {
    _id: 'FAS-3007', category: 'fashion', brand: 'Trekka', name: 'Running Shoes',
    description: 'Light mesh running shoes with a cushioned sole, UK 6 to 11.',
    highlights: ['Mesh upper', 'EVA sole', 'Lace-up', 'Lightweight'],
    pricePaise: rupees(2299), mrpPaise: rupees(3499), stock: 4,
  },
  {
    _id: 'FAS-3008', category: 'fashion', brand: 'Trekka', name: 'Leather Belt',
    description: 'Genuine leather belt with a brushed steel buckle.',
    highlights: ['Genuine leather', 'Steel buckle', '35 mm wide', 'Brown'],
    pricePaise: rupees(399), mrpPaise: rupees(699), stock: 70,
  },
];
