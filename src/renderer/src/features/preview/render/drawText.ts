/**
 * Bridge to the text module's layer drawing. The compositor calls these with
 * the context already translated/rotated/flipped to the layer center and with
 * opacity + blend mode set; the box is L.box.width × L.box.height.
 */
export { drawShapeLayer, drawTextLayer } from '../../text/drawText'
