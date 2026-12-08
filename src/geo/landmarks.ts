import type { CameraPreset, LandmarkModelPlacement } from './types';

// Exact real-world WGS84 coordinates verified against OSM relation/6959413 & building footprints
export const LANDMARK_PLACEMENTS: LandmarkModelPlacement[] = [
  // Group 1: 中信 / 浮响书店 (OSM way/1052591117, shifted 4m NW into lake so 1m glass dives underwater)
  {
    id: 'bookstore',
    modelUrl: './models/bookstore.glb',
    lng: 104.07594,
    lat: 30.39666,
    elevation: 0,
    rotYDeg: 51.6, // Long axis SW-NE parallel to shore, +Y (lake glass) faces NW into water!
    labelName: '中信·浮响书店',
    labelHeight: 19,
    presetId: 'bookstore',
  },

  // Group 2: 成都科创生态岛 / 独角兽岛 (OSM rel/19596754 2号馆 center; includes 1号馆 & 3号馆 at exact relative offsets)
  {
    id: 'unicorn_island',
    modelUrl: './models/unicorn_island.glb',
    lng: 104.10135,
    lat: 30.398365,
    elevation: 0,
    rotYDeg: 0,
    labelName: '成都科创生态岛',
    labelHeight: 30,
    presetId: 'unicorn',
  },

  // Group 3: 成都超算中心“硅立方” (Exact real OSM way/1261402447 inside mirror pool way/1261402450)
  {
    id: 'silicon_cube',
    modelUrl: './models/silicon_cube.glb',
    lng: 104.10594,
    lat: 30.38877,
    elevation: 0,
    rotYDeg: -4.8,
    labelName: '成都超算·硅立方',
    labelHeight: 31,
    presetId: 'silicon',
  },

  // Group 4: 路演中心 & 独角兽码头 (East waterfront right along N-S shore; pier projects 65m West into lake)
  {
    id: 'roadshow_pier',
    modelUrl: './models/roadshow_pier.glb',
    lng: 104.09944,
    lat: 30.40002,
    elevation: 0,
    rotYDeg: 4.0,
    labelName: '路演中心·独角兽码头',
    labelHeight: 15,
    presetId: 'roadshow',
  },

  // Group 5A: 中建滨湖设计总部 (Real OSM parcel way/1281760697 on North Shore)
  {
    id: 'zhongjian_hq',
    modelUrl: './models/zhongjian_hq.glb',
    lng: 104.08756,
    lat: 30.40832,
    elevation: 0,
    rotYDeg: -5.0,
    labelName: '中建滨湖设计总部',
    labelHeight: 60,
    presetId: 'north',
  },

  // Group 5B: 天府菁蓉中心北岸高层幕墙塔楼群 (Strictly inside OSM parcels way/1281760698 & 1281760699, rotY=+20° aligned to street grid)
  {
    id: 'jingrong_towers',
    modelUrl: './models/jingrong_towers.glb',
    lng: 104.08275,
    lat: 30.40792,
    elevation: 0,
    rotYDeg: 20.0,
    labelName: '北岸幕墙塔楼群',
    labelHeight: 132,
    presetId: 'north',
  },

  // Group 6A: 天府新区规划厅 (Exact real OSM way/1246260192, flagship cantilevered lakeside park-city pavilion)
  {
    id: 'planning_hall',
    modelUrl: './models/planning_hall.glb',
    lng: 104.078308,
    lat: 30.397406,
    elevation: 0,
    rotYDeg: 0.7,
    labelName: '天府新区规划厅',
    labelHeight: 26,
    presetId: 'planning',
  },

  // Group 6B: 跨湾浮水廊 (Curving directly over the emerald southwest bay between Bookstore & Planning Hall)
  {
    id: 'floating_gallery',
    modelUrl: './models/floating_gallery.glb',
    lng: 104.07692,
    lat: 30.39822,
    elevation: 0,
    rotYDeg: 24.0,
    presetId: 'planning',
  },

  // Group 6C: 北岸兴隆长滩滨水构筑物 (Right on the real north shore sandy crescent beach)
  {
    id: 'beach_pavilion',
    modelUrl: './models/beach_pavilion.glb',
    lng: 104.08825,
    lat: 30.40658,
    elevation: 0,
    rotYDeg: -10.0,
    labelName: '兴隆长滩',
    labelHeight: 9,
    presetId: 'north',
  },
];

// 7 Smooth Fly-to Camera Presets (Panorama + 6 Landmark Groups)
export const CAMERA_PRESETS: CameraPreset[] = [
  {
    id: 'panorama',
    label: '全景',
    center: [104.0902, 30.3982],
    zoom: 14.12,
    pitch: 58,
    bearing: 10,
    duration: 1800,
  },
  {
    id: 'bookstore',
    label: '浮响书店',
    center: [104.07590, 30.39672],
    zoom: 19.20,
    pitch: 64,
    bearing: 142, // Hero lakeside framing of the 16.4m folded peak, fish-scale roof, CITIC BOOKS sign, ultra-clear interior & underwater koi!
    duration: 1900,
  },
  {
    id: 'unicorn',
    label: '科创生态岛',
    center: [104.1011, 30.3983],
    zoom: 16.35,
    pitch: 60,
    bearing: 48,
    duration: 1800,
  },
  {
    id: 'silicon',
    label: '硅立方',
    center: [104.10602, 30.38874],
    zoom: 18.1,
    pitch: 63,
    bearing: -32,
    duration: 1900,
  },
  {
    id: 'roadshow',
    label: '路演码头',
    center: [104.09915, 30.40002],
    zoom: 17.85,
    pitch: 63,
    bearing: 62,
    duration: 1800,
  },
  {
    id: 'north',
    label: '北岸幕墙',
    center: [104.0853, 30.4076],
    zoom: 16.2,
    pitch: 62,
    bearing: 6,
    duration: 1800,
  },
  {
    id: 'planning',
    label: '规划厅',
    center: [104.07808, 30.39754],
    zoom: 17.85,
    pitch: 60,
    bearing: 150,
    duration: 1800,
  },
];

export const BOOKSTORE_UNDERWATER_CENTER: [number, number] = [104.07594, 30.39666];
