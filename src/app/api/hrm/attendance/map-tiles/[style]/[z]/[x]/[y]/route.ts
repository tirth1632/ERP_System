import { NextResponse } from "next/server";
import { requireHrmActor } from "@/modules/hrm/rbac";
import {
  fetchGoogle2dTile,
  GoogleTileStyle,
} from "@/modules/hrm/services/map-tiles.service";

export async function GET(
  _request: Request,
  context: {
    params: Promise<{ style: string; z: string; x: string; y: string }>;
  }
) {
  const { error } = await requireHrmActor();
  if (error) return error;

  const { style, z: zRaw, x: xRaw, y: yRaw } = await context.params;
  if (style !== "hybrid" && style !== "roadmap") {
    return NextResponse.json({ error: "Invalid tile style" }, { status: 400 });
  }

  const z = Number.parseInt(zRaw, 10);
  const x = Number.parseInt(xRaw, 10);
  const y = Number.parseInt(yRaw, 10);

  if (
    !Number.isInteger(z) ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    z < 0 ||
    z > 22
  ) {
    return NextResponse.json({ error: "Invalid tile coords" }, { status: 400 });
  }

  const maxCoord = 2 ** z;
  if (x < 0 || y < 0 || x >= maxCoord || y >= maxCoord) {
    return NextResponse.json({ error: "Tile out of bounds" }, { status: 400 });
  }

  const tile = await fetchGoogle2dTile(style as GoogleTileStyle, z, x, y);
  if (!tile) {
    return NextResponse.json(
      { error: "Google Map Tiles unavailable" },
      { status: 503 }
    );
  }

  return new NextResponse(tile.data, {
    status: 200,
    headers: {
      "Content-Type": tile.contentType,
      "Cache-Control": "private, max-age=86400",
    },
  });
}
