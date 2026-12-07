'use strict';
const colors = ['Violet', 'Onyx', 'Ivory', 'Ash', 'Plum', 'Slate', 'Lilac', 'Pearl', 'Shadow', 'Amethyst', 'Misty', 'Cosmic'];
const animals = ['Fox', 'Owl', 'Otter', 'Panda', 'Wolf', 'Moth', 'Koala', 'Raven', 'Lynx', 'Frog', 'Whale', 'Gecko'];
module.exports = colors.flatMap((c) => animals.map((a) => `${c} ${a}`));
