# PyPotteryTrace

PyPotteryTrace turns archaeological pottery drawings into structured vector drawings. These are the terms its interface uses.

## Drawing

**Profile**:
The section of the vessel wall, drawn on one side of the symmetry axis.

**Rotation center**:
The point on the drawing that fixes the vessel's symmetry axis. The Profile is revolved around it.
_Avoid_: axis point, center

**Prospect**:
The front view of the vessel: its outline, shading and decorations. "Prospectus" is the name of the category stored in the files; the interface says Prospect.
_Avoid_: Prospectus (in the interface), front view, elevation

**Part**:
A handle, lug or applied element that stands out from the vessel wall.
_Avoid_: applied part, application (except as the Application category)

**Handle**:
A Part with an opening that a hand can grip. It is vertical or horizontal, depending on the direction it runs along the wall.

**Lug**:
A small horizontal Part, usually with no opening.

**Side view**:
A Part's section as it is drawn next to the Profile. It is the source the Part's shape in the Prospect is built from.
_Avoid_: section view, handle side view

**Section**:
The cross-section of a Part at one point along its length (round, oval, square, strap, as drawn, or custom).

**Opening**:
The hole that runs through a Handle, seen from above.
_Avoid_: lume (in the interface), hole

**Crest**:
The outermost line of a horizontal Part, seen from above.

## Prospect Canvas

**Element**:
Whatever the Prospect Canvas is working on: a Prospect or a Side view.

**Phase**:
One of the three steps of the Prospect Canvas: Shading, Decorations, Handles. Each phase shows only its own controls.

**Shading**:
The stippling or grey tone on a Prospect, computed from the Profile revolved around the Rotation center.

**Decoration**:
A mark drawn on a Prospect with a Brush along a path.

**Brush**:
What a Decoration is made of (groove, impressions, bosses, cord…), with its parameters.
_Avoid_: preset (in the interface), tool

**Path mode**:
How the path of a Decoration is drawn: Band, Polyline, Freehand or Single mark.
_Avoid_: tool, stamp
